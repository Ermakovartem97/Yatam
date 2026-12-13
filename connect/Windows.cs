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
    readonly ToolStripMenuItem diagnostics=new ToolStripMenuItem("Диагностика подключения");
    readonly ToolStripMenuItem check=new ToolStripMenuItem("Проверить задания");
    readonly ToolStripMenuItem pause=new ToolStripMenuItem("Пауза");
    readonly ToolStripMenuItem link=new ToolStripMenuItem("Подключить");
    string secret,id,name;
    bool busy,paused;
    class Device { public string secret,id,name; }
    class Reply { public string account=null,id=null,name=null,label=null,prompt=null,receipt=null; }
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
        menu.Items.Add(diagnostics);
        diagnostics.Click+=(s,e)=>Diagnose();
        menu.Items.Add(check);
        menu.Items.Add(pause);
        menu.Items.Add(link);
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
        Set(id==null?"Нет подключения":"Проверяем связь");
        var start=new Timer {Interval=200};
        start.Tick+=(s,e)=>{ start.Dispose(); if(id==null) Manage(); else Tick(); };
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
        pause.Enabled=id!=null && !busy;
        check.Enabled=pause.Enabled && !paused;
        diagnostics.Enabled=!busy;
        link.Enabled=!busy;
        link.Text=id==null?"Подключить":"Отключить компьютер";
    }
    static string Hex(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-","").ToLowerInvariant(); }
    static async Task<Reply> Send(object body) {
        using(var data=new StringContent(Json.Serialize(body),Encoding.UTF8,"application/json"))
        using(var response=await Http.PutAsync(Site+"/api/workspace?view=connect-client",data)) {
            if(response.StatusCode==HttpStatusCode.Unauthorized) throw new Disconnected();
            response.EnsureSuccessStatusCode();
            return Json.Deserialize<Reply>(await response.Content.ReadAsStringAsync());
        }
    }
    void Clear() {
        secret=id=name=null; paused=false;
        if(File.Exists(FileName)) File.Delete(FileName);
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
            if(!Confirm("Подключение к Yatam","В браузере проверь аккаунт и отпечаток, затем нажми «Подключить к аккаунту».\r\n\r\nОтпечаток    "+hash.Substring(0,8).ToUpperInvariant()+"\r\n\r\nПосле этого вернись сюда.","Проверить")) return;
            var reply=await Send(new {action="inspect",secret});
            if(!Confirm("Разрешить приём задач?",reply.account+"\r\n"+reply.name+"\r\n\r\nКаждый запрос к Codex и возврат ответа требуют твоего согласия.","Разрешить")) {
                await Send(new {action="remove",secret,id=reply.id}); return;
            }
            Directory.CreateDirectory(Folder);
            var device=new Device {secret=secret,id=reply.id,name=reply.name};
            File.WriteAllBytes(FileName,ProtectedData.Protect(Encoding.UTF8.GetBytes(Json.Serialize(device)),null,DataProtectionScope.CurrentUser));
            await Send(new {action="activate",secret,id=reply.id});
            id=reply.id; name=reply.name;
            icon.ShowBalloonTip(5000,"Компьютер подключён","Открой задачу → ИИ-помощник → Yatam Connect.",ToolTipIcon.Info);
        } catch(Disconnected) {
            Clear();
            MessageBox.Show("Привязка не найдена. Повтори подключение из трея.","Yatam Connect");
        } catch { MessageBox.Show("Не удалось изменить подключение. Проверь сеть и доступ к профилю Windows.","Yatam Connect"); }
        finally { busy=false; Set(id==null?"Нет подключения":paused?"На паузе":name); }
    }

    async void Tick() {
        if(busy || paused || id==null) return;
        busy=true;
        Set("Проверяем задания");
        string result=name+" · На связи";
        try {
            var job=await Send(new {action="poll",secret,id});
            if(job.receipt==null) return;
            Set("Ждём подтверждения");
            string answer=null;
            try {
                if(Confirm("Передать запрос в Codex?",job.label+"\r\nБудет использован лимит ChatGPT.\r\n\r\n"+job.prompt,"Запустить")) {
                    Set("Codex работает");
                    await Task.Run(()=>Login());
                    await Send(new {action="verify",code=job.receipt});
                    var text=await Task.Run(()=>Run(job.prompt));
                    if(text.Length==0) throw new SetupError("Codex вернул пустой ответ.");
                    if(text.Length>12000) throw new SetupError("Ответ длиннее 12 000 символов. Попроси более короткий ответ.");
                    if(Confirm("Вернуть ответ в Yatam?",text,"Вернуть ответ")) answer=text;
                }
            } catch(HttpRequestException) { throw; }
            catch(TaskCanceledException) { throw; }
            catch(SetupError error) { MessageBox.Show(error.Message,"Yatam Connect"); }
            catch(TimeoutException) { MessageBox.Show("Codex не ответил вовремя. Перед новым запуском проверь задание.","Yatam Connect"); }
            catch { MessageBox.Show("Не удалось выполнить задание. Открой диагностику в меню Connect.","Yatam Connect"); }
            await Send(new {action=answer==null?"decline":"finish",code=job.receipt,answer});
            result=answer==null?"Ответ не отправлен":"Ответ доставлен";
        } catch(Disconnected) {
            Clear(); result="Устройство отключено";
            icon.ShowBalloonTip(4000,"Yatam Connect",result,ToolTipIcon.Info);
        } catch {
            result="Нет связи или задание отменено";
            if(status.Text!="Проверяем задания") MessageBox.Show("Проверь статус в задаче. Не удалось подтвердить доставку.","Yatam Connect");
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
            form.Shown+=(s,e)=>{ preview.Select(0,0); preview.Focus(); form.Activate(); };
            return form.ShowDialog()==DialogResult.OK;
        }
    }

    static async Task<string> ServiceStatus() {
        try {
            using(var response=await Http.GetAsync(Site+"/api/auth/session")) {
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
                ClientSize=new Size(490,384),FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,MinimizeBox=false,
                BackColor=Color.FromArgb(26,27,34),ForeColor=Color.WhiteSmoke,Font=new Font("Segoe UI",10)}) {
                form.Controls.Add(new Label {Text="Диагностика подключения",Font=new Font("Segoe UI",15,FontStyle.Bold),
                    AutoSize=true,Location=new Point(20,18)});
                var values=new Label[3];
                var titles=new[]{"Сервис Yatam","Этот компьютер","Codex CLI"};
                for(int i=0;i<3;i++) {
                    int y=66+i*79;
                    form.Controls.Add(new Label {Text=titles[i],ForeColor=Color.FromArgb(195,184,255),
                        AutoSize=true,Location=new Point(22,y)});
                    values[i]=new Label {Location=new Point(22,y+23),Size=new Size(450,52),UseMnemonic=false};
                    form.Controls.Add(values[i]);
                }
                values[1].Text=id==null?"Нет привязки. Выбери «Подключить» в меню Connect.":name+(paused?"  ·  Пауза":"  ·  Привязка сохранена");
                var refresh=new Button {Text="Проверить ещё раз",Location=new Point(281,325),Size=new Size(185,38),
                    BackColor=Color.FromArgb(195,184,255),ForeColor=Color.Black,FlatStyle=FlatStyle.Flat};
                var help=new LinkLabel {Text="Как настроить Codex",Location=new Point(22,333),AutoSize=true,
                    LinkColor=Color.WhiteSmoke,ActiveLinkColor=Color.White};
                help.LinkClicked+=(s,e)=>Process.Start("https://developers.openai.com/codex/cli/");
                form.Controls.AddRange(new Control[]{refresh,help});
                refresh.Click+=async(s,e)=>{
                    refresh.Enabled=false;
                    values[0].Text=values[2].Text="Проверяем…";
                    var service=ServiceStatus();
                    var codex=Task.Run(()=>CodexStatus());
                    await Task.WhenAll(ShowResult(values[0],service),ShowResult(values[2],codex));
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
    static async Task<string> Run(string prompt,bool version=false) {
        string cwd=Path.Combine(Path.GetTempPath(),"yatam-"+Guid.NewGuid().ToString("N"));
        var info=new ProcessStartInfo {
            FileName=Codex(),UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=cwd,
            RedirectStandardInput=true,RedirectStandardError=true,RedirectStandardOutput=true,
            StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8,
            Arguments=version?"--version":prompt==null?"login status":"exec --ignore-user-config --ignore-rules --skip-git-repo-check --ephemeral --sandbox read-only --color never -c web_search=\\\"disabled\\\" --disable shell_tool --disable unified_exec --disable apps --disable plugins --disable multi_agent -"
        };
        info.EnvironmentVariables.Clear();
        foreach(var key in "PATH PATHEXT SYSTEMROOT WINDIR USERPROFILE HOME APPDATA LOCALAPPDATA TEMP TMP CODEX_HOME LANG".Split(' ')) {
            var value=Environment.GetEnvironmentVariable(key);
            if(value!=null) info.EnvironmentVariables[key]=value;
        }
        Directory.CreateDirectory(cwd);
        try {
            using(var child=Process.Start(info)) {
                var output=child.StandardOutput.ReadToEndAsync();
                var error=child.StandardError.ReadToEndAsync();
                if(prompt!=null) {
                    var bytes=Encoding.UTF8.GetBytes("Дай текстовый ответ. Не используй инструменты, файлы и сетевые источники.\n"+prompt);
                    child.StandardInput.BaseStream.Write(bytes,0,bytes.Length);
                }
                child.StandardInput.Close();
                if(!child.WaitForExit(prompt==null?15000:300000)) { child.Kill(); throw new TimeoutException(); }
                var result=await output.ConfigureAwait(false);
                var diagnostic=await error.ConfigureAwait(false);
                if(child.ExitCode!=0) {
                    if(prompt==null && !version && (result+diagnostic).IndexOf("Not logged in",StringComparison.OrdinalIgnoreCase)>=0)
                        throw new SetupError("Выполни codex login и выбери вход через ChatGPT.");
                    throw new SetupError(prompt==null?"Codex не ответил на проверку. Проверь установку и доступ к профилю.":"Codex завершился с ошибкой. Проверь вход и доступный лимит.");
                }
                return prompt==null?result+diagnostic:result.Trim();
            }
        } finally { try { Directory.Delete(cwd); } catch(IOException) {} }
    }
}
