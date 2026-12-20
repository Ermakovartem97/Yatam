using System;
using System.IO;
using System.Drawing;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

class Setup {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    static string Explain(Exception error, bool installed) {
        int code=error.HResult & 0xffff;
        if(error is UnauthorizedAccessException || error is System.Security.SecurityException || code==5)
            return "Windows отказала в доступе. Проверь права на запись в папку установки и настройки пользователя.";
        if(error is IOException && (code==32 || code==33))
            return "Файл занят. Закрой Yatam Connect в области уведомлений и повтори установку.";
        if(error is IOException && code==112)
            return "Не хватает места на диске. Освободи место и повтори установку.";
        return installed ? "Приложение установлено. Проверь ярлык и автозапуск, затем повтори настройку." :
            "Не удалось записать приложение. Проверь папку установки и скачай установщик заново.";
    }

    [STAThread] static void Main() {
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        var directory=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","Yatam Connect");
        var target=Path.Combine(directory,"YatamConnect.exe");
        var form=new Form {Text="Установка Yatam Connect · Beta",StartPosition=FormStartPosition.CenterScreen,
            BackColor=Color.FromArgb(25,26,30),ForeColor=Color.White,Font=new Font("Segoe UI",10),
            AutoScaleMode=AutoScaleMode.None,AutoScroll=true,MaximizeBox=true};
        var scale=form.Font.Height/19f;
        int gap=(int)Math.Ceiling(8*scale);
        var layout=new TableLayoutPanel {AutoSize=true,AutoSizeMode=AutoSizeMode.GrowAndShrink,ColumnCount=1,Padding=new Padding(3*gap)};
        var title=new Label {Text="Yatam Connect",Font=new Font("Segoe UI",17,FontStyle.Bold),AutoSize=true};
        var path=new Label {Text="Для текущего пользователя\r\n"+directory,AutoSize=true,UseMnemonic=false,
            MaximumSize=new Size((int)(408*scale),0)};
        var start=new CheckBox {Text="Запускать при входе в Windows",AutoSize=true,Checked=Startup.Enabled(target)};
        var launch=new CheckBox {Text="Открыть Connect после установки",AutoSize=true,Checked=true};
        var install=new Button {Text=File.Exists(target)?"Обновить":"Установить",AutoSize=true,Padding=new Padding(2*gap,gap,2*gap,gap),
            FlatStyle=FlatStyle.Flat,BackColor=Color.FromArgb(199,197,248),ForeColor=Color.FromArgb(36,33,59)};
        foreach(Control item in new Control[]{title,path,start,launch,install}) {
            item.Margin=new Padding(0,0,0,gap);
            layout.Controls.Add(item);
        }
        form.Controls.Add(layout);
        var work=Screen.FromPoint(Cursor.Position).WorkingArea;
        var preferred=layout.GetPreferredSize(Size.Empty);
        form.ClientSize=new Size(Math.Min(preferred.Width+SystemInformation.VerticalScrollBarWidth,work.Width-4*gap),
            Math.Min(preferred.Height,work.Height-6*gap));
        form.AcceptButton=install;
        form.Shown+=(s,e)=>install.Focus();
        install.Click+=(s,e)=>{
            bool installed=false;
            try {
                Directory.CreateDirectory(directory);
                var temp=Path.Combine(directory,Guid.NewGuid().ToString("N"));
                try {
                    using(var resource=typeof(Setup).Assembly.GetManifestResourceStream("Client"))
                    using(var file=new FileStream(temp,FileMode.CreateNew,FileAccess.Write)) resource.CopyTo(file);
                    if(File.Exists(target)) File.Replace(temp,target,null);
                    else File.Move(temp,target);
                } finally { if(File.Exists(temp)) File.Delete(temp); }
                installed=true;
                Startup.Set(target,start.Checked);
                var programs=Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                var shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                dynamic link=((dynamic)shell).CreateShortcut(Path.Combine(programs,"Yatam Connect.lnk"));
                link.TargetPath=target;
                link.Save();
                if(launch.Checked) {
                    try { Process.Start(target); }
                    catch(Exception) { MessageBox.Show(form,"Не удалось запустить Connect. Открой его из меню «Пуск».","Установка завершена"); }
                }
                form.Close();
            } catch(Exception error) {
                MessageBox.Show(form,Explain(error,installed),installed?"Настройка не завершена":"Установка не завершена",
                    MessageBoxButtons.OK,MessageBoxIcon.Warning);
            }
        };
        Application.Run(form);
    }
}
