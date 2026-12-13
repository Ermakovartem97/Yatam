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
    readonly ToolStripMenuItem check=new ToolStripMenuItem("Проверить задания");
    readonly ToolStripMenuItem pause=new ToolStripMenuItem("Пауза");
    readonly ToolStripMenuItem link=new ToolStripMenuItem("Подключить");
    string secret,id,name;
    bool busy,paused;
    class Device { public string secret,id,name; }
    class Reply { public string account=null,id=null,name=null,label=null,prompt=null,receipt=null; }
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
                    if(text.Length==0 || text.Length>12000) throw new Exception();
                    if(Confirm("Вернуть ответ в Yatam?",text,"Вернуть ответ")) answer=text;
                }
            } catch(HttpRequestException) { throw; } catch {
                MessageBox.Show("Проверь, что установлен codex.exe и выполнен вход через ChatGPT. Возможен также тайм-аут или слишком длинный ответ.","Yatam Connect");
            }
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

    static async Task Login() {
        var message=await Run(null).ConfigureAwait(false);
        if(message.IndexOf("Logged in using ChatGPT",StringComparison.OrdinalIgnoreCase)<0) throw new Exception();
    }
    static string Codex() {
        var root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"OpenAI","Codex","bin");
        var paths=Environment.GetEnvironmentVariable("PATH").Split(';').Where(Path.IsPathRooted);
        if(Directory.Exists(root)) paths=paths.Concat(Directory.GetDirectories(root).OrderByDescending(Directory.GetLastWriteTimeUtc));
        return paths.Select(dir=>Path.Combine(dir,"codex.exe")).First(File.Exists);
    }
    static async Task<string> Run(string prompt) {
        string cwd=Path.Combine(Path.GetTempPath(),"yatam-"+Guid.NewGuid().ToString("N"));
        var info=new ProcessStartInfo {
            FileName=Codex(),UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=cwd,
            RedirectStandardInput=true,RedirectStandardError=true,RedirectStandardOutput=true,
            StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8,
            Arguments=prompt==null?"login status":"exec --ignore-user-config --ignore-rules --skip-git-repo-check --ephemeral --sandbox read-only --color never -c web_search=\\\"disabled\\\" --disable shell_tool --disable unified_exec --disable apps --disable plugins --disable multi_agent -"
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
                if(child.ExitCode!=0) throw new Exception();
                var result=await output.ConfigureAwait(false);
                var diagnostic=await error.ConfigureAwait(false);
                return prompt==null?result+diagnostic:result.Trim();
            }
        } finally { try { Directory.Delete(cwd); } catch(IOException) {} }
    }
}
