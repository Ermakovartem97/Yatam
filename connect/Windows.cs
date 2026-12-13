using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Drawing;
using System.Diagnostics;
using System.Windows.Forms;
using System.Threading.Tasks;
using System.Security.Cryptography;
using System.Web.Script.Serialization;


class Connect : ApplicationContext {
    const string Site="https://yatam.vercel.app";
    static readonly string Folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Yatam Connect");
    static readonly string FileName=Path.Combine(Folder,"device.dat");
    static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
    static readonly HttpClient Http=new HttpClient(new HttpClientHandler {AllowAutoRedirect=false,UseCookies=false}) {Timeout=TimeSpan.FromSeconds(15)};
    readonly NotifyIcon icon=new NotifyIcon();
    readonly Timer timer=new Timer {Interval=25000};
    readonly ToolStripMenuItem status=new ToolStripMenuItem {Enabled=false};
    readonly ToolStripMenuItem saved=new ToolStripMenuItem("Сохранённое задание");
    readonly ToolStripMenuItem diagnostics=new ToolStripMenuItem("Диагностика подключения");
    readonly ToolStripMenuItem check=new ToolStripMenuItem("Проверить задания");
    readonly ToolStripMenuItem pause=new ToolStripMenuItem("Пауза");
    readonly ToolStripMenuItem link=new ToolStripMenuItem("Подключить");
    string secret,id,name;
    bool busy,paused;
    class Device { public string secret,id,name; }
    class Reply { public bool started=false; public string state=null; public string engine=null,account=null,id=null,name=null,label=null,prompt=null,receipt=null; }
    class SetupError : Exception { public SetupError(string text):base(text) {} }
    class Session { public bool ready=false; }
    class Disconnected : Exception {}

    [STAThread] static void Main(string[] args) {
        ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
        if(args.Contains("--check")) {
            try { Login().GetAwaiter().GetResult(); Environment.Exit(0); }
            catch { Environment.Exit(1); }
        }
        bool first;
        using(var mutex=new System.Threading.Mutex(true,@"Local\YatamConnectTray",out first)) {
            Application.EnableVisualStyles();
            if(!first) { MessageBox.Show("Yatam Connect уже запущен. Открой значок в трее."); return; }
            Application.Run(new Connect());
        }
    }

    Connect() {
        var menu=new ContextMenuStrip();
        menu.Items.Add(status);
        menu.Items.Add("Открыть Yatam",null,(s,e)=>Process.Start(Site));
        menu.Items.Add("Мои подключения",null,(s,e)=>Process.Start(Site.TrimEnd('/')+"/#profile/connections"));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(link);
        menu.Items.Add(saved);
        saved.Click+=(s,e)=>InspectPending();
        menu.Items.Add(diagnostics);
        diagnostics.Click+=(s,e)=>Diagnose();
        menu.Items.Add(check);
        menu.Items.Add(pause);
        var startup=new ToolStripMenuItem("Запускать при входе в Windows");
        menu.Opening+=(s,e)=>startup.Checked=Startup.Enabled(Application.ExecutablePath);
        startup.Click+=(s,e)=>{
            try { Startup.Set(Application.ExecutablePath,!startup.Checked); }
            catch(Exception) { MessageBox.Show("Windows не разрешила изменить автозапуск.","Yatam Connect"); }
        };
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(startup);
        menu.Items.Add("Выход",null,(s,e)=>{ if(!busy || Confirm("Выйти из Connect?","Текущая передача может прерваться.","Выйти")) ExitThread(); });
        icon.ContextMenuStrip=menu;
        using(var tile=new Bitmap(32,32))
        using(var canvas=Graphics.FromImage(tile))
        using(var font=new Font("Segoe UI",18,FontStyle.Bold)) {
            canvas.Clear(Color.FromArgb(195,184,255));
            canvas.DrawString("Y",font,Brushes.MidnightBlue,4,0);
            icon.Icon=Icon.FromHandle(tile.GetHicon());
        }
        icon.Visible=true;
        icon.DoubleClick+=(s,e)=>menu.Show(Cursor.Position);
        pause.Click+=(s,e)=>{
            paused=!paused;
            pause.Text=paused?"Продолжить":"Пауза";
            if(paused) Set("На паузе"); else Tick();
        };
        link.Click+=(s,e)=>Manage();
        check.Click+=(s,e)=>Tick();
        timer.Tick+=(s,e)=>Tick();
        try {
            var device=Json.Deserialize<Device>(Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(FileName),null,DataProtectionScope.CurrentUser)));
            secret=device.secret; id=device.id; name=device.name;
        } catch { id=null; }
        if(File.Exists(PendingFile)) {
            try { pending=LoadDelivery(PendingFile); blocked=pending.device!=id; }
            catch { blocked=true; MessageBox.Show("Не удалось прочитать сохранённое задание. Файл оставлен без изменений.","Yatam Connect"); }
        }
        Set(blocked?"Проверь сохранённое задание":id==null?"Нет подключения":"Проверяем связь");
        var start=new Timer {Interval=200};
        start.Tick+=(s,e)=>{ start.Dispose(); if(!blocked && id==null) Manage(); else Tick(); };
        start.Start();
        timer.Start();
    }
    protected override void ExitThreadCore() {
        timer.Dispose();
        icon.Visible=false; icon.Dispose();
        base.ExitThreadCore();
    }
    void Set(string text) {
        status.Text=text.Replace("&","&&");
        icon.Text="Yatam Connect · "+text.Substring(0,Math.Min(text.Length,44));
        pause.Visible=check.Visible=id!=null;
        pause.Enabled=id!=null && !busy;
        check.Enabled=pause.Enabled && !paused && !blocked;
        saved.Visible=pending!=null;
        saved.Enabled=!busy;
        diagnostics.Enabled=!busy;
        link.Enabled=!busy;
        link.Text=id==null?"Подключить":"Отключить компьютер";
    }
    static string Hex(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-","").ToLowerInvariant(); }
    // .NET Framework uses Host for TLS hostname validation and SNI.
    // Switch only on transport failures. Never replay a claim or a start.
    static bool alternate;
    static async Task<HttpResponseMessage> Request(string path,HttpContent content=null) {
        bool fallback=alternate;
        using(var request=new HttpRequestMessage(content==null?HttpMethod.Get:HttpMethod.Put,
            (fallback?"https://76.76.21.21":Site)+path)) {
            request.Headers.Host=new Uri(Site).Host;
            request.Content=content;
            try { return await Http.SendAsync(request); }
            catch(HttpRequestException) { alternate=!fallback; throw; }
            catch(TaskCanceledException) { alternate=!fallback; throw; }
        }
    }
    static async Task<Reply> Send(object body) {
        using(var data=new StringContent(Json.Serialize(body),Encoding.UTF8,"application/json"))
        using(var response=await Request("/api/workspace?view=connect-client",data)) {
            if(response.StatusCode==HttpStatusCode.Unauthorized) throw new Disconnected();
            if(response.StatusCode==HttpStatusCode.Conflict || response.StatusCode==HttpStatusCode.Forbidden ||
                response.StatusCode==HttpStatusCode.BadRequest || response.StatusCode==HttpStatusCode.Gone) throw new Rejected();
            response.EnsureSuccessStatusCode();
            return Json.Deserialize<Reply>(await response.Content.ReadAsStringAsync());
        }
    }
    void Clear() {
        if(pending!=null) blocked=true;
        secret=id=name=null; paused=false;
        if(File.Exists(FileName)) File.Delete(FileName);
    }
    async Task<Reply> WaitForPair(string fingerprint) {
        using(var form=new Form {Text="Yatam Connect",StartPosition=FormStartPosition.CenterScreen,
            ClientSize=new Size(415,175),FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,
            BackColor=Color.FromArgb(26,27,34),ForeColor=Color.WhiteSmoke,Font=new Font("Segoe UI",10)}) {
            var label=new Label {Text="Сверь отпечаток и нажми «Подключить к аккаунту» в браузере. Это окно обновится автоматически.",
                Location=new Point(20,18),Size=new Size(375,64)};
            var code=new Label {Text=fingerprint,Font=new Font("Segoe UI",16,FontStyle.Bold),Location=new Point(20,100),
                AutoSize=true,ForeColor=Color.FromArgb(195,184,255)};
            var cancel=new Button {Text="Отмена",Location=new Point(268,99),Size=new Size(120,38),FlatStyle=FlatStyle.Flat};
            cancel.Click+=(s,e)=>form.Close();
            form.Controls.AddRange(new Control[]{label,code,cancel});
            form.Show();
            var until=DateTime.UtcNow.AddMinutes(5);
            while(form.Visible && DateTime.UtcNow<until) {
                await Task.Delay(3000);
                if(!form.Visible) return null;
                try {
                    var reply=await Send(new {action="inspect",secret});
                    return form.Visible?reply:null;
                } catch(Disconnected) { if(form.Visible) label.Text="Сверь отпечаток и нажми «Подключить к аккаунту» в браузере. Это окно обновится автоматически."; }
                catch(HttpRequestException) { if(form.Visible) label.Text="Проверяем другой маршрут к Yatam…"; }
                catch(TaskCanceledException) { if(form.Visible) label.Text="Сервер не ответил. Пробуем ещё раз…"; }
            }
            if(form.Visible) MessageBox.Show("Время ожидания истекло. Подключи компьютер заново из трея.","Yatam Connect");
            return null;
        }
    }
    async void Manage() {
        if(busy) return;
        busy=true;
        Set("Настройка подключения");
        try {
            if(id!=null) {
                if(!Confirm("Отключить компьютер?",name+"\r\nНеоконченные передачи будут отменены.","Отключить")) return;
                await Send(new {action="remove",secret,id});
                Clear();
                return;
            }
            byte[] random=new byte[32];
            using(var rng=RandomNumberGenerator.Create()) rng.GetBytes(random);
            secret=Hex(random);
            string hash;
            using(var sha=SHA256.Create()) hash=Hex(sha.ComputeHash(Encoding.UTF8.GetBytes(secret)));
            Process.Start(Site+"/connect.html#"+hash);
            var reply=await WaitForPair(hash.Substring(0,8).ToUpperInvariant());
            if(reply==null) return;
            if(!Confirm("Разрешить приём задач?",reply.account+"\r\n"+reply.name+"\r\n\r\nКаждый запрос к исполнителю и возврат ответа требуют твоего согласия.","Разрешить")) {
                await Send(new {action="remove",secret,id=reply.id}); return;
            }
            Directory.CreateDirectory(Folder);
            var device=new Device {secret=secret,id=reply.id,name=reply.name};
            File.WriteAllBytes(FileName,ProtectedData.Protect(Encoding.UTF8.GetBytes(Json.Serialize(device)),null,DataProtectionScope.CurrentUser));
            await Send(new {action="activate",secret,id=reply.id,opencode=HasOpenCode()});
            id=reply.id; name=reply.name;
            icon.ShowBalloonTip(5000,"Компьютер подключён","Открой задачу → ИИ-помощник → Yatam Connect.",ToolTipIcon.Info);
        } catch(Disconnected) {
            Clear();
            MessageBox.Show("Привязка не найдена. Повтори подключение из трея.","Yatam Connect");
        } catch { MessageBox.Show("Не удалось изменить подключение. Проверь сеть и доступ к профилю Windows.","Yatam Connect"); }
        finally { busy=false; Set(id==null?"Нет подключения":paused?"На паузе":name); }
    }

    static readonly string PendingFile=Path.Combine(Folder,"pending.dat");
    class Delivery { public string action,code,answer,device; }
    class Rejected : Exception {}
    Delivery pending;
    bool blocked;

    static void SaveDelivery(string path,Delivery item) {
        var bytes=ProtectedData.Protect(Encoding.UTF8.GetBytes(Json.Serialize(item)),null,DataProtectionScope.CurrentUser);
        string temporary=path+".tmp";
        using(var file=new FileStream(temporary,FileMode.Create,FileAccess.Write,FileShare.None)) {
            file.Write(bytes,0,bytes.Length);
            file.Flush(true);
        }
        if(File.Exists(path)) File.Replace(temporary,path,null);
        else File.Move(temporary,path);
    }
    static Delivery LoadDelivery(string path) {
        return Json.Deserialize<Delivery>(Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(path),null,DataProtectionScope.CurrentUser)));
    }
    void Stage(string action,string code,string answer=null) {
        pending=new Delivery {action=action,code=code,answer=answer,device=id};
        SaveDelivery(PendingFile,pending);
    }
    void Forget() {
        File.Delete(PendingFile);
        pending=null; blocked=false;
    }
    void InspectPending() {
        if(busy || pending==null) return;
        if(pending.action=="review" && pending.device==id && !paused && pending.answer.Length<=12000) { blocked=false; Tick(); return; }
        busy=true;
        Set("Сохранённое задание");
        try {
            var text=pending.answer ?? "Запуск мог состояться. Проверь историю задания перед новым запросом.";
            if(Confirm("Сохранённое задание",text+"\r\n\r\nСкопируй нужный текст перед удалением. Это удалит локальную копию и остановит доставку.","Удалить копию")) Forget();
        } catch { MessageBox.Show("Не удалось удалить локальную копию.","Yatam Connect"); }
        finally { busy=false; Set(paused?"На паузе":id==null?"Нет подключения":"Проверяем связь"); }
        Tick();
    }
    async Task<string> Deliver() {
        if(pending.action=="review") {
            if(pending.answer.Length>12000) {
                blocked=true;
                MessageBox.Show("Ответ длиннее 12 000 символов. Скопируй его через меню «Сохранённое задание».","Yatam Connect");
                return "Ответ сохранён на компьютере";
            }
            bool approved=Confirm("Вернуть ответ в Yatam?",pending.answer+"\r\n\r\nПри обрыве связи Connect повторит только доставку. Чтобы оставить ответ на компьютере, нажми «Отмена».","Вернуть ответ");
            if(!approved && !Confirm("Удалить ответ без отправки?","Если закроешь это окно, ответ останется в Connect. Вернуться к нему можно из трея.","Удалить ответ")) {
                blocked=true;
                return "Ответ ждёт проверки";
            }
            Stage(approved?"finish":"decline",pending.code,approved?pending.answer:null);
        }
        var item=pending;
        var reply=await Send(new {item.action,item.code,item.answer});
        var expected=item.action=="finish"?"done":item.action=="decline"?"declined":"unknown";
        if(reply==null || reply.state!=expected) throw new HttpRequestException();
        Forget();
        return expected=="done"?"Ответ доставлен":expected=="unknown"?"Результат неизвестен":"Ответ не отправлен";
    }
    async Task Execute(Reply job) {
        bool open=job.engine=="opencode";
        if(job.engine!=null && !open && job.engine!="codex") { Stage("decline",job.receipt); return; }
        var program=open?"OpenCode":"Codex";
        var notice=open?"OpenCode Zen · "+OpenModel+". Текст может использоваться для обучения. Не отправляй секреты.":"Будет использован лимит ChatGPT.";
        if(!Confirm("Передать запрос в "+program+"?",job.label+"\r\n"+notice+"\r\n\r\n"+job.prompt,"Запустить")) {
            Stage("decline",job.receipt);
            return;
        }
        Set("Проверяем "+program);
        try { await Task.Run(()=>open?CheckOpenCode():Login()); }
        catch(Exception error) {
            Stage("decline",job.receipt);
            MessageBox.Show(error is SetupError?error.Message:"Проверь вход в меню диагностики.","Yatam Connect");
            return;
        }
        // A restart can only report uncertainty or deliver saved text. Never persist an executable prompt.
        Stage("unknown",job.receipt);
        var permission=await Send(new {action="start",code=job.receipt});
        if(permission==null || !permission.started) throw new Rejected();
        Set(program+" работает");
        string text;
        try {
            text=await Task.Run(()=>Run(job.prompt,false,open));
            if(text.Length==0) throw new SetupError(program+" вернул пустой ответ.");
        } catch(Exception error) {
            MessageBox.Show(error is SetupError?error.Message:"Запуск прервался. Проверь расход лимита перед новым заданием.","Yatam Connect");
            return;
        }
        Stage("review",job.receipt,text);
    }
    async void Tick() {
        if(busy || paused || id==null || blocked) return;
        busy=true;
        Set(pending==null?"Проверяем задания":"Восстанавливаем передачу");
        string result=name+" · На связи";
        try {
            if(pending==null) {
                var job=await Send(new {action="poll",secret,id,opencode=HasOpenCode()});
                if(job.receipt==null) return;
                Set("Ждём подтверждения");
                await Execute(job);
            }
            result=await Deliver();
        } catch(Disconnected) {
            Clear(); result="Устройство отключено";
            icon.ShowBalloonTip(4000,"Yatam Connect",result,ToolTipIcon.Info);
        } catch(Rejected) {
            blocked=true;
            result="Доставка остановлена";
            icon.ShowBalloonTip(6000,result,"Задание недоступно. Проверь «Сохранённое задание» в трее.",ToolTipIcon.Warning);
        } catch(Exception error) {
            if(error is IOException || error is UnauthorizedAccessException || error is CryptographicException) {
                blocked=true;
                result="Ошибка локального хранения";
                MessageBox.Show("Не закрывай Connect. Проверь доступ к профилю Windows и скопируй ответ через «Сохранённое задание».","Yatam Connect");
            } else result=pending==null?"Нет связи · повтор через 25 с":"Повтор доставки через 25 с";
        } finally { busy=false; Set(result); }
    }

    static bool Confirm(string title,string text,string action) {
        using(var form=new Form {Text="Yatam Connect",StartPosition=FormStartPosition.CenterScreen,
            ClientSize=new Size(530,365),MinimumSize=new Size(440,340),MaximizeBox=false,
            BackColor=Color.FromArgb(26,27,34),ForeColor=Color.White,Font=new Font("Segoe UI",10)}) {
            var heading=new Label {Text=title,Font=new Font("Segoe UI",14,FontStyle.Bold),AutoSize=true,Location=new Point(20,18)};
            var preview=new TextBox {Multiline=true,ReadOnly=true,ScrollBars=ScrollBars.Vertical,
                ForeColor=Color.WhiteSmoke,BackColor=form.BackColor,BorderStyle=BorderStyle.None,
                Location=new Point(24,66),Size=new Size(482,225),Anchor=AnchorStyles.Top|AnchorStyles.Bottom|AnchorStyles.Left|AnchorStyles.Right,
                Text=text.Replace("\r\n","\n").Replace("\n","\r\n")};
            var yes=new Button {Text=action,DialogResult=DialogResult.OK,Location=new Point(342,307),Size=new Size(164,38),
                BackColor=Color.FromArgb(195,184,255),ForeColor=Color.Black,FlatStyle=FlatStyle.Flat,Anchor=AnchorStyles.Bottom|AnchorStyles.Right};
            var no=new Button {Text="Отмена",DialogResult=DialogResult.Cancel,Location=new Point(220,307),Size=new Size(110,38),
                FlatStyle=FlatStyle.Flat,Anchor=yes.Anchor};
            form.CancelButton=no;
            form.Controls.AddRange(new Control[]{heading,preview,no,yes});
            form.Shown+=(s,e)=>{ form.TopMost=true; form.TopMost=false; preview.Select(0,0); preview.Focus(); form.Activate(); };
            return form.ShowDialog()==DialogResult.OK;
        }
    }

    static async Task<string> ServiceStatus() {
        try {
            using(var response=await Request("/api/auth/session")) {
                if(!response.IsSuccessStatusCode) return "Сервер ответил с ошибкой. Повтори проверку позже.";
                var session=Json.Deserialize<Session>(await response.Content.ReadAsStringAsync());
                return session.ready?"Сервис доступен":"Сервис ещё настраивается";
            }
        } catch { return "Нет связи. Проверь, открывается ли yatam.vercel.app."; }
    }
    static async Task<string> CodexStatus() {
        string version="";
        try {
            var output=await Run(null,true).ConfigureAwait(false);
            var match=System.Text.RegularExpressions.Regex.Match(output,@"(?im)^codex-cli ([0-9]+\.[0-9]+\.[0-9]+)");
            if(match.Success) version=match.Groups[1].Value+"  ·  ";
            await Login().ConfigureAwait(false);
            return version+"Вход через ChatGPT подтверждён";
        } catch(SetupError error) { return version+error.Message; }
        catch(TimeoutException) { return version+"Проверка заняла слишком долго. Попробуй ещё раз."; }
        catch { return version+"Не удалось запустить Codex. Проверь установку."; }
    }
    static async Task ShowResult(Label label,Task<string> result) {
        var text=await result;
        if(!label.IsDisposed) label.Text=text;
    }
    void Diagnose() {
        if(busy) return;
        busy=true;
        var previous=status.Text.Replace("&&","&");
        Set("Диагностика");
        try {
            using(var form=new Form {Text="Yatam Connect",StartPosition=FormStartPosition.CenterScreen,
                ClientSize=new Size(490,463),FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,MinimizeBox=false,
                BackColor=Color.FromArgb(26,27,34),ForeColor=Color.WhiteSmoke,Font=new Font("Segoe UI",10)}) {
                form.Controls.Add(new Label {Text="Диагностика подключения",Font=new Font("Segoe UI",15,FontStyle.Bold),
                    AutoSize=true,Location=new Point(20,18)});
                var values=new Label[4];
                var titles=new[]{"Сервис Yatam","Этот компьютер","Codex CLI","OpenCode"};
                for(int i=0;i<titles.Length;i++) {
                    int y=66+i*79;
                    form.Controls.Add(new Label {Text=titles[i],ForeColor=Color.FromArgb(195,184,255),
                        AutoSize=true,Location=new Point(22,y)});
                    values[i]=new Label {Location=new Point(22,y+23),Size=new Size(450,52),UseMnemonic=false};
                    form.Controls.Add(values[i]);
                }
                values[1].Text=id==null?"Нет привязки. Выбери «Подключить» в меню Connect.":name+(paused?"  ·  Пауза":"  ·  Привязка сохранена");
                var refresh=new Button {Text="Проверить ещё раз",Location=new Point(281,404),Size=new Size(185,38),
                    BackColor=Color.FromArgb(195,184,255),ForeColor=Color.Black,FlatStyle=FlatStyle.Flat};
                var help=new LinkLabel {Text="Как настроить Codex",Location=new Point(22,412),AutoSize=true,
                    LinkColor=Color.WhiteSmoke,ActiveLinkColor=Color.White};
                help.LinkClicked+=(s,e)=>Process.Start("https://developers.openai.com/codex/cli/");
                form.Controls.AddRange(new Control[]{refresh,help});
                refresh.Click+=async(s,e)=>{
                    refresh.Enabled=false;
                    values[0].Text=values[2].Text=values[3].Text="Проверяем…";
                    var service=ServiceStatus();
                    var codex=Task.Run(()=>CodexStatus());
                    await Task.WhenAll(ShowResult(values[0],service),ShowResult(values[2],codex),ShowResult(values[3],Task.Run(()=>OpenStatus())));
                    if(!form.IsDisposed) refresh.Enabled=true;
                };
                form.Shown+=(s,e)=>refresh.PerformClick();
                form.ShowDialog();
            }
        } finally { busy=false; Set(previous); }
    }

    static async Task Login() {
        CheckLogin(await Run(null).ConfigureAwait(false));
    }
    static void CheckLogin(string message) {
        if(message.IndexOf("Logged in using ChatGPT",StringComparison.OrdinalIgnoreCase)>=0) return;
        if(message.IndexOf("API key",StringComparison.OrdinalIgnoreCase)>=0)
            throw new SetupError("Выбран API-ключ. Для заданий Connect нужен вход через ChatGPT.");
        throw new SetupError("Вход не подтверждён. Выполни codex login и выбери ChatGPT.");
    }
    static string Codex() {
        var root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"OpenAI","Codex","bin");
        return FindCodex(root,Environment.GetEnvironmentVariable("PATH"));
    }
    static string FindCodex(string root,string searchPath) {
        var paths=(searchPath ?? "").Split(';').Select(p=>p.Trim().Trim('"')).Where(p=>p.Length>2 && p[1]==':' && p[2]=='\\');
        if(Directory.Exists(root)) paths=paths.Concat(Directory.GetDirectories(root).OrderByDescending(Directory.GetLastWriteTimeUtc));
        var file=paths.Select(dir=>Path.Combine(dir,"codex.exe")).FirstOrDefault(File.Exists);
        if(file==null) throw new SetupError("Не найден codex.exe. Установи Codex CLI и перезапусти Connect.");
        return file;
    }
    const string OpenVersion="1.19.6";
    const string OpenModel="opencode/deepseek-v4.1-flash-free";
    static string OpenPath { get { return Path.Combine(Path.GetDirectoryName(typeof(Connect).Assembly.Location),"opencode.exe"); } }
    static bool HasOpenCode() { return File.Exists(OpenPath); }
    static async Task CheckOpenCode() {
        if(!HasOpenCode()) throw new SetupError("Положи opencode.exe "+OpenVersion+" рядом с YatamConnect.exe.");
        if((await Run(null,true,true).ConfigureAwait(false)).Trim()!=OpenVersion)
            throw new SetupError("Нужна проверенная версия OpenCode "+OpenVersion+".");
    }
    static async Task<string> OpenStatus() {
        try {
            await CheckOpenCode().ConfigureAwait(false);
            return OpenVersion+" · DeepSeek Flash Free · лимит проверяется при запуске";
        } catch(SetupError error) { return error.Message; }
        catch { return "Не удалось запустить OpenCode."; }
    }
    class Part { public string text=null; }
    class EventRow { public string type=null; public Part part=null; }
    static string OpenAnswer(string output) {
        var answer=new StringBuilder();
        bool finished=false;
        foreach(var line in output.Split(new[]{'\n'},StringSplitOptions.RemoveEmptyEntries)) {
            var row=Json.Deserialize<EventRow>(line);
            if(row.type=="error" || row.type=="tool_use") throw new SetupError("OpenCode не завершил запрос. Проверь доступность модели.");
            if(row.type=="text" && row.part!=null) answer.AppendLine(row.part.text);
            if(row.type=="step_finish") finished=true;
        }
        if(!finished || answer.Length==0) throw new SetupError("OpenCode не вернул готовый ответ.");
        return answer.ToString().Trim();
    }
    static void IsolateOpenCode(ProcessStartInfo info,string cwd) {
        var env=info.EnvironmentVariables;
        foreach(var key in "HOME USERPROFILE APPDATA LOCALAPPDATA XDG_CONFIG_HOME XDG_DATA_HOME XDG_STATE_HOME XDG_CACHE_HOME".Split(' ')) env[key]=cwd;
        foreach(var key in "DISABLE_AUTOUPDATE DISABLE_DEFAULT_PLUGINS DISABLE_CLAUDE_CODE DISABLE_PROJECT_CONFIG".Split(' ')) env["OPENCODE_"+key]="1";
        env["OPENCODE_CONFIG_CONTENT"]=@"{""agent"":{""title"":{""disable"":true},""summary"":{""disable"":true}},""permission"":""deny"",""share"":""disabled"",""autoupdate"":false,""snapshot"":false,""enabled_providers"":[""opencode""]}";
    }
    static async Task<string> Run(string prompt,bool version=false,bool open=false) {
        string cwd=Path.Combine(Path.GetTempPath(),"yatam-"+Guid.NewGuid().ToString("N"));
        var info=new ProcessStartInfo {
            FileName=open?OpenPath:Codex(),UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=cwd,
            RedirectStandardInput=true,RedirectStandardError=true,RedirectStandardOutput=true,
            StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8,
            Arguments=version?"--version":open?"run --pure --print-logs --format json --model "+OpenModel:prompt==null?"login status":"exec --ignore-user-config --ignore-rules --skip-git-repo-check --ephemeral --sandbox read-only --color never -c web_search=\\\"disabled\\\" --disable shell_tool --disable unified_exec --disable apps --disable plugins --disable multi_agent -"
        };
        info.EnvironmentVariables.Clear();
        foreach(var key in (open?"SYSTEMROOT WINDIR TEMP TMP":"PATH PATHEXT SYSTEMROOT WINDIR USERPROFILE HOME APPDATA LOCALAPPDATA TEMP TMP CODEX_HOME LANG").Split(' ')) {
            var value=Environment.GetEnvironmentVariable(key);
            if(value!=null) info.EnvironmentVariables[key]=value;
        }
        if(open) IsolateOpenCode(info,cwd);
        Directory.CreateDirectory(cwd);
        try {
            using(var child=Process.Start(info)) {
                var output=child.StandardOutput.ReadToEndAsync();
                bool limit=false;
                child.ErrorDataReceived+=(s,e)=>{
                    if(open && e.Data!=null && e.Data.Contains("Free usage limit reached")) {
                        limit=true;
                        try { child.Kill(); } catch(InvalidOperationException) {}
                    }
                };
                Task<string> error=null;
                if(open) child.BeginErrorReadLine(); else error=child.StandardError.ReadToEndAsync();
                if(prompt!=null) {
                    var bytes=Encoding.UTF8.GetBytes("Дай текстовый ответ. Не используй инструменты, файлы и сетевые источники.\n"+prompt);
                    child.StandardInput.BaseStream.Write(bytes,0,bytes.Length);
                }
                child.StandardInput.Close();
                if(!child.WaitForExit(prompt==null?15000:300000)) { child.Kill(); throw new TimeoutException(); }
                var result=await output.ConfigureAwait(false);
                if(open) {
                    child.WaitForExit();
                    if(limit) throw new SetupError("Лимит бесплатной модели OpenCode исчерпан. Платного переключения нет.");
                    if(child.ExitCode!=0) throw new SetupError("OpenCode недоступен. Проверь сеть и лимит модели.");
                    return version?result:OpenAnswer(result);
                }
                var diagnostic=await error.ConfigureAwait(false);
                if(child.ExitCode!=0) {
                    if(prompt==null && !version && (result+diagnostic).IndexOf("Not logged in",StringComparison.OrdinalIgnoreCase)>=0)
                        throw new SetupError("Выполни codex login и выбери вход через ChatGPT.");
                    throw new SetupError(prompt==null?"Codex не ответил на проверку. Проверь установку и доступ к профилю.":"Codex завершился с ошибкой. Проверь вход и доступный лимит.");
                }
                return prompt==null?result+diagnostic:result.Trim();
            }
        } finally { try { Directory.Delete(cwd,open); } catch(IOException) {} catch(UnauthorizedAccessException) {} }
    }
}
