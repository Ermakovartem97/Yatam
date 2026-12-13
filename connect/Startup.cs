using Microsoft.Win32;

static class Startup {
    const string Key=@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run";
    const string Name="Yatam Connect";
    public static bool Enabled(string path) {
        return Registry.GetValue(Key,Name,null) as string=="\""+path+"\"";
    }
    public static void Set(string path,bool enabled) {
        if(enabled) Registry.SetValue(Key,Name,"\""+path+"\"");
        else if(Enabled(path)) {
            using(var key=Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run",true))
                key.DeleteValue(Name,false);
        }
    }
}
