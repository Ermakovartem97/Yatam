using System;
using System.IO;
using System.Drawing;
using System.Diagnostics;
using System.Windows.Forms;

class Setup {
    [STAThread] static void Main() {
        Application.EnableVisualStyles();
        var directory=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","Yatam Connect");
        var target=Path.Combine(directory,"YatamConnect.exe");
        var form=new Form {Text="Установка Yatam Connect",ClientSize=new Size(456,304),StartPosition=FormStartPosition.CenterScreen,
            BackColor=Color.FromArgb(25,26,30),ForeColor=Color.White,Font=new Font("Segoe UI",10),FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false};
        var title=new Label {Text="Yatam Connect",Font=new Font("Segoe UI",17,FontStyle.Bold),Location=new Point(24,18),AutoSize=true};
        var path=new Label {Text="Для текущего пользователя\r\n"+directory,Location=new Point(24,66),Size=new Size(408,64),AutoEllipsis=true};
        var start=new CheckBox {Text="Запускать при входе в Windows",Location=new Point(24,142),AutoSize=true,Checked=Startup.Enabled(target)};
        var launch=new CheckBox {Text="Открыть Connect после установки",Location=new Point(24,178),AutoSize=true,Checked=true};
        var install=new Button {Text=File.Exists(target)?"Обновить":"Установить",Location=new Point(24,232),Size=new Size(144,38),
            FlatStyle=FlatStyle.Flat,BackColor=Color.FromArgb(199,197,248),ForeColor=Color.FromArgb(36,33,59)};
        form.Controls.AddRange(new Control[]{title,path,start,launch,install});
        form.AcceptButton=install;
        form.Shown+=(s,e)=>install.Focus();
        install.Click+=(s,e)=>{
            try {
                Directory.CreateDirectory(directory);
                var temp=Path.Combine(directory,Guid.NewGuid().ToString("N"));
                try {
                    using(var resource=typeof(Setup).Assembly.GetManifestResourceStream("Client"))
                    using(var file=new FileStream(temp,FileMode.CreateNew,FileAccess.Write)) resource.CopyTo(file);
                    if(File.Exists(target)) File.Replace(temp,target,null);
                    else File.Move(temp,target);
                } finally { if(File.Exists(temp)) File.Delete(temp); }
                Startup.Set(target,start.Checked);
                var programs=Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                var shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                dynamic link=((dynamic)shell).CreateShortcut(Path.Combine(programs,"Yatam Connect.lnk"));
                link.TargetPath=target;
                link.Save();
                if(launch.Checked) {
                    try { Process.Start(target); }
                    catch(Exception) { MessageBox.Show("Открой Yatam Connect из меню «Пуск».","Установка завершена"); }
                }
                form.Close();
            } catch(Exception error) { MessageBox.Show("Закрой Connect в трее и повтори установку.\r\n"+error.Message,"Установка не завершена"); }
        };
        Application.Run(form);
    }
}
