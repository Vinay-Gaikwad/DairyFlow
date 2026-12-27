using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

// A per-user x64 installer for environments where the NSIS compiler is unavailable.
internal static class Setup
{
    const string Product = "Gayatri Dudh Sankalen";
    const string Version = "1.0.26";
    const string UninstallRoot = @"Software\Microsoft\Windows\CurrentVersion\Uninstall";
    const string OwnKey = "GayatriDudhSankalen";
    const string Uninstaller = "Uninstall Gayatri.exe";
    const string AppExe = "Gayatri Dudh Sankalen.exe";

    static Stream Resource(string name) {
        var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
        if (stream == null) throw new IOException("Missing installer resource: " + name);
        return stream;
    }

    static string FindInstall(out string keyName) {
        keyName = OwnKey;
        using (var root = Registry.CurrentUser.OpenSubKey(UninstallRoot)) {
            if (root != null) foreach (string name in root.GetSubKeyNames()) {
                using (var key = root.OpenSubKey(name)) {
                    string display = key == null ? null : key.GetValue("DisplayName") as string;
                    if (display == null || !(String.Equals(display, Product, StringComparison.OrdinalIgnoreCase)
                        || display.StartsWith(Product + " ", StringComparison.OrdinalIgnoreCase))) continue;
                    string location = key.GetValue("InstallLocation") as string;
                    if (String.IsNullOrWhiteSpace(location)) {
                        string uninstall = key.GetValue("UninstallString") as string;
                        if (!String.IsNullOrEmpty(uninstall) && uninstall[0] == '"') {
                            int end = uninstall.IndexOf('"', 1);
                            if (end > 1) location = Path.GetDirectoryName(uninstall.Substring(1, end - 1));
                        }
                    }
                    if (!String.IsNullOrWhiteSpace(location) && File.Exists(Path.Combine(location, AppExe))) {
                        keyName = name;
                        return location;
                    }
                }
            }
        }
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", Product);
    }

    static string SafePath(string root, string relative) {
        string prefix = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        string full = Path.GetFullPath(Path.Combine(prefix, relative));
        if (!full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw new IOException("Invalid package path.");
        return full;
    }

    static void Shortcut(string location, string target) {
        Type type = Type.GetTypeFromProgID("WScript.Shell");
        if (type == null) return;
        dynamic shell = Activator.CreateInstance(type);
        dynamic link = shell.CreateShortcut(location);
        link.TargetPath = target;
        link.WorkingDirectory = Path.GetDirectoryName(target);
        link.IconLocation = Path.Combine(Path.GetDirectoryName(target), @"resources\dairyflow.ico");
        link.Save();
    }

    [STAThread]
    static void Main(string[] args) {
        Application.EnableVisualStyles();
        try {
#if UNINSTALL
            Remove();
#else
            string keyName;
            string location = FindInstall(out keyName);
            if (MessageBox.Show("Install " + Product + " " + Version + " to:\n" + location + "\n\nClose the dairy application before continuing.",
                Product + " Setup", MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return;
            if (Process.GetProcessesByName(Path.GetFileNameWithoutExtension(AppExe)).Length != 0) {
                MessageBox.Show("Please close Gayatri Dudh Sankalen and run Setup again.", Product + " Setup");
                return;
            }
            Directory.CreateDirectory(location);
            using (var stream = Resource("payload.zip"))
            using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
                foreach (var entry in zip.Entries) {
                    if (String.IsNullOrEmpty(entry.Name)) continue;
                    string path = SafePath(location, entry.FullName.Replace('/', Path.DirectorySeparatorChar));
                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    using (var input = entry.Open())
                    using (var output = File.Create(path)) input.CopyTo(output);
                }
            }
            using (var input = Resource("uninstall.exe"))
            using (var output = File.Create(Path.Combine(location, Uninstaller))) input.CopyTo(output);
            string app = Path.Combine(location, AppExe);
            Shortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Product + ".lnk"), app);
            Shortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Product + ".lnk"), app);
            using (var key = Registry.CurrentUser.CreateSubKey(UninstallRoot + "\\" + keyName)) {
                key.SetValue("DisplayName", Product);
                key.SetValue("DisplayVersion", Version);
                key.SetValue("InstallLocation", location);
                key.SetValue("DisplayIcon", Path.Combine(location, @"resources\dairyflow.ico"));
                key.SetValue("UninstallString", "\"" + Path.Combine(location, Uninstaller) + "\"");
                key.DeleteValue("QuietUninstallString", false);
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
            MessageBox.Show(Product + " " + Version + " is installed.", Product + " Setup", MessageBoxButtons.OK, MessageBoxIcon.Information);
#endif
        } catch (Exception error) {
            MessageBox.Show(error.Message, Product + " Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

#if UNINSTALL
    static void Remove() {
        string location = Path.GetDirectoryName(Application.ExecutablePath);
        if (!File.Exists(Path.Combine(location, AppExe))) throw new IOException("The application folder could not be verified.");
        string keyName;
        string registeredLocation = FindInstall(out keyName);
        if (!String.Equals(Path.GetFullPath(registeredLocation), Path.GetFullPath(location), StringComparison.OrdinalIgnoreCase)) keyName = null;
        if (MessageBox.Show("Remove " + Product + "? Your dairy data will be kept.", Product,
            MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
        if (Process.GetProcessesByName(Path.GetFileNameWithoutExtension(AppExe)).Length != 0)
            throw new IOException("Close the dairy application before uninstalling.");
        var folders = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using (var reader = new StreamReader(Resource("manifest.txt"), Encoding.UTF8)) {
            string relative;
            while ((relative = reader.ReadLine()) != null) {
                if (relative.Length == 0) continue;
                string path = SafePath(location, relative.Replace('/', Path.DirectorySeparatorChar));
                if (File.Exists(path)) File.Delete(path);
                string folder = Path.GetDirectoryName(path);
                while (folder != null && !String.Equals(folder, location, StringComparison.OrdinalIgnoreCase)) {
                    folders.Add(folder);
                    folder = Path.GetDirectoryName(folder);
                }
            }
        }
        var ordered = new List<string>(folders);
        ordered.Sort((a, b) => b.Length.CompareTo(a.Length));
        foreach (string folder in ordered) if (Directory.Exists(folder) && Directory.GetFileSystemEntries(folder).Length == 0) Directory.Delete(folder);
        foreach (string folder in new [] { Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Environment.GetFolderPath(Environment.SpecialFolder.Programs) }) {
            string link = Path.Combine(folder, Product + ".lnk");
            if (File.Exists(link)) File.Delete(link);
        }
        if (keyName != null) Registry.CurrentUser.DeleteSubKeyTree(UninstallRoot + "\\" + keyName, false);
        // The running executable is removed after it exits. Only delete this file and an empty folder.
        string quote = location.Replace("'", "''");
        string command = "Start-Sleep -Seconds 3; Remove-Item -LiteralPath '" + quote + "\\" + Uninstaller + "' -Force -ErrorAction SilentlyContinue; if ((Get-ChildItem -LiteralPath '" + quote + "' -Force | Measure-Object).Count -eq 0) { Remove-Item -LiteralPath '" + quote + "' -ErrorAction SilentlyContinue }";
        Process.Start(new ProcessStartInfo("powershell.exe", "-NoProfile -NonInteractive -EncodedCommand " + Convert.ToBase64String(Encoding.Unicode.GetBytes(command))) { CreateNoWindow = true, UseShellExecute = false, WindowStyle = ProcessWindowStyle.Hidden });
    }
#endif
}
