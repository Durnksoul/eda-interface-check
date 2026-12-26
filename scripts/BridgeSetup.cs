using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Diagnostics;
using System.Windows.Forms;
using System.Security.Cryptography;
using Microsoft.Win32;
using System.Text.RegularExpressions;
[assembly: AssemblyTitle("PCB Signal Simulator - Agent Bridge Setup")]
[assembly: AssemblyVersion("1.0.0.0")]
class BridgeSetup {
    const string Title = "PCB信号仿真 · 本机 Agent 桥接";
    static string[] files = {"node.exe", "codex-launcher.mjs", "codex-bridge.mjs", "LICENSE.txt"};
    static void Extract(string dest) {
        Directory.CreateDirectory(dest);
        foreach (string name in files) {
            string target = Path.Combine(dest, name);
            using(var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            using(Stream source = name == "node.exe" ? (Stream)new GZipStream(resource, CompressionMode.Decompress) : resource) {
                if (source == null) throw new InvalidDataException(name);
                if (File.Exists(target)) {
                    using(var hash = SHA256.Create())
                    using(var previous = File.OpenRead(target)) {
                        if (BitConverter.ToString(hash.ComputeHash(previous)) == BitConverter.ToString(hash.ComputeHash(source))) continue;
                    }
                    throw new IOException(name + " 与已有版本不同，请先关闭旧助手并检查安装目录。");
                }
                using(var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write)) source.CopyTo(output);
            }
        }
    }

    static void Launch(string dest) {
        var start = new ProcessStartInfo(Path.Combine(dest, "node.exe"), "\"" + Path.Combine(dest, "codex-launcher.mjs") + "\"") {
            WorkingDirectory=dest, UseShellExecute=false, CreateNoWindow=true };
        using(var settings = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Internet Settings")) {
            if (settings != null && Convert.ToString(settings.GetValue("ProxyEnable")) == "1") {
                var match = Regex.Match(Convert.ToString(settings.GetValue("ProxyServer")) ?? "", @"(?:^|[=;])(?:https?://)?(?:127\.0\.0\.1|localhost):(\d{2,5})(?:;|$)");
                if(match.Success && int.Parse(match.Groups[1].Value) <= 65535) {
                    foreach (var key in new[]{"HTTP_PROXY","HTTPS_PROXY"})
                        if(String.IsNullOrEmpty(start.EnvironmentVariables[key])) start.EnvironmentVariables[key]="http://127.0.0.1:"+match.Groups[1].Value;
                }
            }
        }
        start.EnvironmentVariables["NO_PROXY"]="127.0.0.1,localhost,"+start.EnvironmentVariables["NO_PROXY"];
        if (String.IsNullOrEmpty(start.EnvironmentVariables["PCB_DSH_BIN"])) {
            foreach (var group in new[]{Environment.SpecialFolder.Programs, Environment.SpecialFolder.CommonPrograms}) {
                string folder = Environment.GetFolderPath(group);
                if (!Directory.Exists(folder)) continue;
                try {
                    foreach (var path in Directory.GetFiles(folder, "DeepSeek Harness.lnk", SearchOption.AllDirectories)) {
                        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                        string target = shell.CreateShortcut(path).TargetPath;
                        if (Path.GetFileName(target) != "DeepSeek Harness.exe") continue;
                        string cli = Path.Combine(Path.GetDirectoryName(target), @"resources\runtime\cli\bin\dsh.cmd");
                        if (File.Exists(cli)) { start.EnvironmentVariables["PCB_DSH_BIN"]=cli; break; }
                    }
                } catch (UnauthorizedAccessException) { continue; }
                if (!String.IsNullOrEmpty(start.EnvironmentVariables["PCB_DSH_BIN"])) break;
            }
        }
        Process.Start(start);
    }
    [STAThread] static int Main(string[] args) {
        bool check = args.Length == 1 && args[0] == "--check";
        try {
            if (!Environment.Is64BitOperatingSystem) throw new Exception("需要 Windows x64。");
            if (check) {
                // Test extraction without changing login settings or starting a service.
                string temp = Path.Combine(Path.GetTempPath(), "PCBCheck-" + Guid.NewGuid().ToString("N"));
                try {
                    Extract(temp);
                    foreach (var script in new [] {"--version", "--check codex-launcher.mjs", "--check codex-bridge.mjs"}) {
                        var test = new ProcessStartInfo(Path.Combine(temp, "node.exe"), script) {
                            WorkingDirectory=temp, UseShellExecute=false, CreateNoWindow=true };
                        using(var p = Process.Start(test)) { p.WaitForExit(); if(p.ExitCode != 0) return 2; }
                    }
                } finally {
                    foreach (string file in files) File.Delete(Path.Combine(temp,file));
                    Directory.Delete(temp);
                }
                return 0;
            }
            string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PCB-Signal-Simulator");
            string dest = Path.Combine(root, "bridge-" + Assembly.GetExecutingAssembly().GetName().Version.ToString(3));
            string installed = Path.Combine(dest, "BridgeSetup.exe");
            if (args.Length == 1 && args[0] == "--start" && String.Equals(Application.ExecutablePath, installed, StringComparison.OrdinalIgnoreCase)) {
                Launch(dest);
                return 0;
            }
            string startup = Environment.GetFolderPath(Environment.SpecialFolder.Startup);
            string link = Path.Combine(startup, "PCB Signal Simulator Agent.lnk");
            string legacy = Path.Combine(startup, "PCB Signal Simulator Codex Launcher.vbs");
            bool old = File.Exists(legacy) || File.Exists(link);
            string prompt = "安装内置 Node.js 和助手到\n" + dest +
                "\n\n将为当前用户添加 Windows 登录启动快捷方式，立即启动助手。仅监听本机 33785 和 33784，按需调用已配置的 Agent。不会安装 Agent 或更改系统 PATH。" +
                (old ? "\n将更新本扩展的旧启动项。若旧进程在运行，注销后生效。" : "") +
                "\n\n可在 Windows 启动应用中禁用。是否安装？";
            if (MessageBox.Show(prompt, Title, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 0;
            Extract(dest);
            if (!File.Exists(installed)) File.Copy(Application.ExecutablePath, installed);
            Directory.CreateDirectory(startup);
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic shortcut = shell.CreateShortcut(link);
            shortcut.TargetPath = installed;
            shortcut.Arguments = "--start";
            shortcut.WorkingDirectory = dest;
            shortcut.WindowStyle = 7;
            shortcut.Description = Title;
            shortcut.Save();
            if (File.Exists(legacy)) File.Move(legacy, Path.Combine(root, "legacy-" + Guid.NewGuid().ToString("N") + ".vbs.disabled"));
            Launch(dest);
            MessageBox.Show("已安装。返回扩展点击「重新检测」。如旧版仍在运行，请注销并重新登录 Windows。", Title);
            return 0;
        } catch(Exception e) {
            if(!check) MessageBox.Show(e.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}