using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Reflection;
using System.Windows.Forms;
using System.Drawing;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;

[assembly: AssemblyTitle("SOUNDSCAPE Desktop")]
[assembly: AssemblyProduct("SOUNDSCAPE")]
[assembly: AssemblyDescription("SOUNDSCAPE local music player")]
[assembly: AssemblyVersion("1.8.0.65534")]
[assembly: AssemblyFileVersion("1.8.0.65534")]
[assembly: AssemblyInformationalVersion("1.8.0")]
[assembly: AssemblyCopyright("Copyright (c) 2026 Bong712")]

internal static class Program
{
    private const string ProductName = "SOUNDSCAPE";
    private const string AppVersion = "1.8.0";
    private static int startedProcessId;
    private static System.Threading.EventWaitHandle activationSignal;
    internal static System.Threading.WaitHandle ActivationSignal { get { return activationSignal; } }
    private const uint CreateNoWindow = 0x08000000;
    private const uint StartfUseShowWindow = 0x00000001;
    private const uint StartfUseStdHandles = 0x00000100;
    private const ushort SwHide = 0;
    private const uint GenericRead = 0x80000000;
    private const uint FileAppendData = 0x00000004;
    private const uint FileShareRead = 0x00000001;
    private const uint FileShareWrite = 0x00000002;
    private const uint OpenAlways = 4;
    private const uint OpenExisting = 3;
    private const uint FileAttributeNormal = 0x00000080;

    private static readonly string ProductRoot = GetProductRoot();
    private static readonly string AppRoot = Path.Combine(ProductRoot, "app-v" + AppVersion);
    private static readonly string DataRoot = Path.Combine(ProductRoot, "music-data-v3");
    internal static string DesktopAssets { get { return Path.Combine(AppRoot, "dist"); } }
    internal static System.Threading.Tasks.Task<int> ServicePreparation { get; private set; }

    private static string GetProductRoot()
    {
        var overridePath = Environment.GetEnvironmentVariable("SOUNDSCAPE_HOME");
        if (string.IsNullOrWhiteSpace(overridePath))
            overridePath = Environment.GetEnvironmentVariable("RHINE_HOME");
        return string.IsNullOrWhiteSpace(overridePath)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SoundScape")
            : Path.GetFullPath(overridePath);
    }

    private static void CopyDirectoryRecursive(string sourceDir, string destDir)
    {
        Directory.CreateDirectory(destDir);
        foreach (var file in Directory.GetFiles(sourceDir))
        {
            var target = Path.Combine(destDir, Path.GetFileName(file));
            if (!File.Exists(target)) File.Copy(file, target, false);
        }
        foreach (var dir in Directory.GetDirectories(sourceDir))
        {
            CopyDirectoryRecursive(dir, Path.Combine(destDir, Path.GetFileName(dir)));
        }
    }

    private static void MigrateLegacyUserDataIfNeeded()
    {
        if (!string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("SOUNDSCAPE_HOME"))
            || !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("RHINE_HOME")))
        {
            return;
        }
        if (Directory.Exists(DataRoot)) return;
        var legacyDataRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Rhine Music",
            "music-data-v3");
        if (!Directory.Exists(legacyDataRoot)) return;
        try { CopyDirectoryRecursive(legacyDataRoot, DataRoot); } catch { }
    }

    private static readonly Stopwatch StartupClock = Stopwatch.StartNew();
    internal static void TraceStartup(string stage)
    {
        var file = Environment.GetEnvironmentVariable("RHINE_STARTUP_TRACE");
        if (string.IsNullOrWhiteSpace(file)) return;
        try { File.AppendAllText(file, StartupClock.ElapsedMilliseconds + "|" + stage + Environment.NewLine); } catch { }
    }

    internal static void RecordStartupFailure(Exception error)
    {
        try { Directory.CreateDirectory(ProductRoot); File.WriteAllText(Path.Combine(ProductRoot, "startup-error.log"), DateTime.UtcNow.ToString("o") + Environment.NewLine + error.ToString(), Encoding.UTF8); } catch { }
    }

    [STAThread]
    private static int Main()
    {
        AppDomain.CurrentDomain.AssemblyResolve += ResolveWebViewAssembly;
        ConfigureDpiAwareness();
        try
        {
            Run();
            return 0;
        }
        catch (Exception exception)
        {
            try { Directory.CreateDirectory(ProductRoot); File.WriteAllText(Path.Combine(ProductRoot, "startup-error.log"), DateTime.UtcNow.ToString("o") + Environment.NewLine + exception.ToString(), Encoding.UTF8); } catch { }
            ShowMessage(exception.Message, ProductName + " 启动失败");
            return 1;
        }
    }

    private static Assembly ResolveWebViewAssembly(object sender, ResolveEventArgs args)
    {
        var name = new AssemblyName(args.Name).Name;
        if (!name.StartsWith("Microsoft.Web.WebView2.", StringComparison.Ordinal)) return null;
        var file = Path.Combine(AppRoot, name + ".dll");
        return File.Exists(file) ? Assembly.LoadFrom(file) : null;
    }

    private static void Run()
    {
        Directory.CreateDirectory(ProductRoot);
        MigrateLegacyUserDataIfNeeded();
        using (var activation = new System.Threading.EventWaitHandle(false, System.Threading.EventResetMode.AutoReset, @"Local\SoundScapeDesktop-Activate-v1"))
        using (var launchMutex = new System.Threading.Mutex(false, @"Local\SoundScapeDesktop-v1"))
        {
            activationSignal = activation;
            bool ownsMutex;
            try
            {
                ownsMutex = launchMutex.WaitOne(TimeSpan.Zero);
            }
            catch (System.Threading.AbandonedMutexException)
            {
                ownsMutex = true;
            }

            if (!ownsMutex)
            {
                activation.Set();
                return;
            }

            try
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                OpenDesktop();
            }
            finally
            {
                if (startedProcessId > 0) { try { Process.GetProcessById(startedProcessId).Kill(); } catch { } }
                launchMutex.ReleaseMutex();
            }
        }
    }

    private static int SelectDesktopPort()
    {
                var ports = new[] { 5175, 5176, 5177, 5178, 5179, 5180, 5181, 5182, 5183, 5184, 5173 };
                var states = new ProbeState[ports.Length];
                System.Threading.Tasks.Parallel.For(0, ports.Length,
                    new System.Threading.Tasks.ParallelOptions { MaxDegreeOfParallelism = ports.Length },
                    index => { states[index] = Probe(ports[index]); });

                var running = Array.IndexOf(states, ProbeState.Own);
                if (running >= 0)
                {
                    return ports[running];
                }

                var free = Array.IndexOf(states, ProbeState.Free);
                if (free < 0)
                {
                    throw new InvalidOperationException("没有可用的本机端口（5175–5184、5173）。请关闭占用这些端口的程序后再启动。");
                }

                return ports[free];
    }

    private static int PrepareDesktop(System.Threading.CancellationToken cancellation, int port)
    {
                cancellation.ThrowIfCancellationRequested();
                EnsurePayloadExtracted(cancellation);
                TraceStartup("payload-ready");
                Directory.CreateDirectory(DataRoot);
                SetDllDirectoryW(AppRoot);
                if (Probe(port) == ProbeState.Own) return port;
                if (!IsPortFree(port)) throw new InvalidOperationException("音乐服务端口刚被其他程序占用，请重新打开应用。");
                // Bounded fault injection for isolated startup tests only.
                int delay;
                if (!string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("RHINE_STARTUP_TRACE"))
                    && int.TryParse(Environment.GetEnvironmentVariable("RHINE_STARTUP_TEST_SERVICE_DELAY_MS"), out delay)
                    && delay > 0 && delay <= 10000)
                {
                    if (cancellation.WaitHandle.WaitOne(delay)) cancellation.ThrowIfCancellationRequested();
                }
                cancellation.ThrowIfCancellationRequested();
                StartMusicService(port);
                // Use elapsed time: iteration counts previously allowed only
                // about 12 seconds despite the message promising 30 seconds.
                var serviceWait = Stopwatch.StartNew();
                while (serviceWait.Elapsed < TimeSpan.FromSeconds(60))
                {
                    cancellation.ThrowIfCancellationRequested();
                    if (ServiceExited())
                    {
                        var failedLog = Path.Combine(DataRoot, "player-service.log");
                        throw new InvalidOperationException("播放器服务提前退出。日志位置：" + failedLog
                            + Environment.NewLine + ReadLogTail(failedLog));
                    }
                    ThreadSleep(100);
                    if (Probe(port) == ProbeState.Own)
                    {
                        return port;
                    }
                }

                var logPath = Path.Combine(DataRoot, "player-service.log");
                throw new InvalidOperationException("播放器服务未能在 60 秒内就绪。日志位置：" + logPath
                    + Environment.NewLine + ReadLogTail(logPath));
    }

    private static bool ServiceExited()
    {
        if (startedProcessId <= 0) return false;
        try { using (var process = Process.GetProcessById(startedProcessId)) return process.HasExited; }
        catch (ArgumentException) { return true; }
    }

    private static void EnsurePayloadExtracted(System.Threading.CancellationToken cancellation)
    {
        var uiReady = DesktopUiReady();
        var markerPath = Path.Combine(AppRoot, ".payload-ready");
        string payloadIdentity;
        using (var identity = typeof(Program).Assembly.GetManifestResourceStream("SoundScapePayload.sha256"))
        {
            if (identity == null) throw new InvalidOperationException("安装包缺少资源校验信息。");
            using (var reader = new StreamReader(identity)) payloadIdentity = reader.ReadToEnd().Trim();
        }
        if (File.Exists(markerPath)
            && File.ReadAllText(markerPath, Encoding.UTF8).Trim() == payloadIdentity
            && File.Exists(Path.Combine(AppRoot, "node.exe"))
            && File.Exists(Path.Combine(AppRoot, "scripts", "music-server.mjs"))
            && File.Exists(Path.Combine(AppRoot, "dist", "index.html"))
            && File.Exists(Path.Combine(AppRoot, "Microsoft.Web.WebView2.WinForms.dll"))
            && File.Exists(Path.Combine(AppRoot, "WebView2Loader.dll")))
        {
            return;
        }

        Directory.CreateDirectory(AppRoot);
        using (var resource = OpenPayloadStream())
        {
            if (resource == null)
            {
                throw new InvalidOperationException("安装包缺少内置播放器资源。");
            }

            {
                using (var archive = new ZipArchive(resource, ZipArchiveMode.Read))
                {
                    var root = Path.GetFullPath(AppRoot).TrimEnd(Path.DirectorySeparatorChar)
                        + Path.DirectorySeparatorChar;
                    foreach (var entry in archive.Entries)
                    {
                        cancellation.ThrowIfCancellationRequested();
                        var relative = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                        var destination = Path.GetFullPath(Path.Combine(AppRoot, relative));
                        if (!destination.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                        {
                            throw new InvalidDataException("播放器资源包含无效路径。");
                        }

                        if (entry.FullName.EndsWith("/", StringComparison.Ordinal))
                        {
                            Directory.CreateDirectory(destination);
                            continue;
                        }

                        // The verified embedded UI is already in use by WebView.
                        // Never rewrite its files while serving the first frame.
                        if (uiReady && File.Exists(destination) && (entry.FullName.StartsWith("dist/", StringComparison.Ordinal) || entry.FullName == "Microsoft.Web.WebView2.Core.dll" || entry.FullName == "Microsoft.Web.WebView2.WinForms.dll" || entry.FullName == "WebView2Loader.dll")) continue;
                        Directory.CreateDirectory(Path.GetDirectoryName(destination));
                        using (var input = entry.Open())
                        using (var output = new FileStream(destination, FileMode.Create, FileAccess.Write, FileShare.None))
                        {
                            input.CopyTo(output);
                        }
                    }
                }
            }
        }

        File.WriteAllText(markerPath, payloadIdentity, Encoding.UTF8);
    }

    private enum ProbeState
    {
        Free,
        Busy,
        Own,
    }

    private static ProbeState Probe(int port)
    {
        if (IsPortFree(port))
        {
            return ProbeState.Free;
        }

        try
        {
            var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
            request.Proxy = null;
            request.Timeout = 800;
            request.ReadWriteTimeout = 800;
            using (var response = (HttpWebResponse)request.GetResponse())
            {
                if (response.StatusCode != HttpStatusCode.OK)
                {
                    return ProbeState.Busy;
                }

                string body;
                using (var reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                {
                    body = reader.ReadToEnd();
                }

                var health = new JavaScriptSerializer().DeserializeObject(body) as Dictionary<string, object>;
                if (health == null || !health.ContainsKey("service") || !health.ContainsKey("projectDir")
                    || !health.ContainsKey("pid"))
                {
                    return ProbeState.Busy;
                }

                var service = Convert.ToString(health["service"]);
                var project = Convert.ToString(health["projectDir"]);
                var pid = Convert.ToInt64(health["pid"]);
                return service == "soundscape-local-music" && PathsEqual(project, AppRoot) && pid > 0
                    ? ProbeState.Own : ProbeState.Busy;
            }
        }
        catch (WebException)
        {
            return ProbeState.Busy;
        }
        catch
        {
            return ProbeState.Busy;
        }
    }

    private static bool IsPortFree(int port)
    {
        var listener = new TcpListener(IPAddress.Loopback, port);
        try
        {
            listener.Start(1);
            return true;
        }
        catch (SocketException)
        {
            return false;
        }
        finally
        {
            listener.Stop();
        }
    }

    private static bool PathsEqual(string left, string right)
    {
        try
        {
            var normalizedLeft = Path.GetFullPath(left).TrimEnd(Path.DirectorySeparatorChar);
            var normalizedRight = Path.GetFullPath(right).TrimEnd(Path.DirectorySeparatorChar);
            return string.Equals(normalizedLeft, normalizedRight, StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    private static string NormalizeHttpProxy(string value)
    {
        if (String.IsNullOrWhiteSpace(value)) return null;
        value = value.Trim();
        if (!value.Contains("://")) value = "http://" + value;
        Uri uri;
        return Uri.TryCreate(value, UriKind.Absolute, out uri) &&
            (uri.Scheme == "http" || uri.Scheme == "https") ? value : null;
    }

    private static void ConfigureMusicProxy()
    {
        var mode = "direct";
        var http = Environment.GetEnvironmentVariable("HTTP_PROXY") ?? Environment.GetEnvironmentVariable("http_proxy");
        var https = Environment.GetEnvironmentVariable("HTTPS_PROXY") ?? Environment.GetEnvironmentVariable("https_proxy");
        var all = NormalizeHttpProxy(Environment.GetEnvironmentVariable("ALL_PROXY"));
        http = NormalizeHttpProxy(http) ?? all; https = NormalizeHttpProxy(https) ?? all;
        if (http != null || https != null) mode = "environment";
        else try
        {
            using (var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Internet Settings"))
            {
                if (key != null && Convert.ToInt32(key.GetValue("ProxyEnable", 0)) != 0)
                {
                    var server = Convert.ToString(key.GetValue("ProxyServer", ""));
                    if (!server.Contains("=")) http = https = NormalizeHttpProxy(server);
                    else foreach (var item in server.Split(';'))
                    {
                        var pair = item.Split(new[] { '=' }, 2);
                        if (pair.Length != 2) continue;
                        if (pair[0].Trim().Equals("http", StringComparison.OrdinalIgnoreCase)) http = NormalizeHttpProxy(pair[1]);
                        if (pair[0].Trim().Equals("https", StringComparison.OrdinalIgnoreCase)) https = NormalizeHttpProxy(pair[1]);
                    }
                    https = https ?? http; http = http ?? https;
                    mode = http != null || https != null ? "system" : "unsupported";
                }
                else if (key != null && !String.IsNullOrEmpty(Convert.ToString(key.GetValue("AutoConfigURL", "")))) mode = "pac";
            }
        } catch { mode = "unavailable"; }
        if (http != null) Environment.SetEnvironmentVariable("HTTP_PROXY", http);
        if (https != null) Environment.SetEnvironmentVariable("HTTPS_PROXY", https);
        Environment.SetEnvironmentVariable("NODE_USE_ENV_PROXY", "1");
        var bypass = Environment.GetEnvironmentVariable("NO_PROXY") ?? Environment.GetEnvironmentVariable("no_proxy") ?? "";
        Environment.SetEnvironmentVariable("NO_PROXY", bypass + ",localhost,127.0.0.1,::1");
        Environment.SetEnvironmentVariable("SOUNDSCAPE_PROXY_MODE", mode);
    }

    private static void StartMusicService(int port)
    {
        var nodePath = Path.Combine(AppRoot, "node.exe");
        var scriptPath = Path.Combine(AppRoot, "scripts", "music-server.mjs");
        var logPath = Path.Combine(DataRoot, "player-service.log");
        var security = new SecurityAttributes
        {
            Length = Marshal.SizeOf(typeof(SecurityAttributes)),
            InheritHandle = true,
        };

        var logHandle = CreateFileW(logPath, FileAppendData, FileShareRead | FileShareWrite,
            ref security, OpenAlways, FileAttributeNormal, IntPtr.Zero);
        if (logHandle == new IntPtr(-1))
        {
            throw new Win32Exception(Marshal.GetLastWin32Error(), "无法打开播放器服务日志。");
        }

        var nullHandle = CreateFileW("NUL", GenericRead, FileShareRead | FileShareWrite,
            ref security, OpenExisting, FileAttributeNormal, IntPtr.Zero);
        if (nullHandle == new IntPtr(-1))
        {
            CloseHandle(logHandle);
            throw new Win32Exception(Marshal.GetLastWin32Error(), "无法初始化播放器服务输入流。");
        }

        var previousDataDir = Environment.GetEnvironmentVariable("MUSIC_DATA_DIR");
        var proxyEnvironment = new Dictionary<string, string>();
        foreach (var name in new[] { "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "NODE_USE_ENV_PROXY", "SOUNDSCAPE_PROXY_MODE" }) proxyEnvironment[name] = Environment.GetEnvironmentVariable(name);
        try
        {
            var startup = new StartupInfo
            {
                Size = Marshal.SizeOf(typeof(StartupInfo)),
                Flags = StartfUseShowWindow | StartfUseStdHandles,
                ShowWindow = SwHide,
                StandardInput = nullHandle,
                StandardOutput = logHandle,
                StandardError = logHandle,
            };
            var commandLine = new StringBuilder(
                QuoteArgument(nodePath) + " " + QuoteArgument(scriptPath) + " --port " + port);

            Environment.SetEnvironmentVariable("MUSIC_DATA_DIR", DataRoot);
            ConfigureMusicProxy();
            ProcessInformation processInformation;
            if (!CreateProcessW(nodePath, commandLine, IntPtr.Zero, IntPtr.Zero, true,
                    CreateNoWindow, IntPtr.Zero, AppRoot, ref startup,
                    out processInformation))
            {
                throw new Win32Exception(Marshal.GetLastWin32Error(), "无法启动内置音乐服务。");
            }

            CloseHandle(processInformation.Thread);
            startedProcessId = checked((int)processInformation.ProcessId);
            CloseHandle(processInformation.Process);
        }
        finally
        {
            Environment.SetEnvironmentVariable("MUSIC_DATA_DIR", previousDataDir);
            foreach (var pair in proxyEnvironment) Environment.SetEnvironmentVariable(pair.Key, pair.Value);
            CloseHandle(nullHandle);
            CloseHandle(logHandle);
        }
    }

    private static string QuoteArgument(string argument)
    {
        if (argument.Length > 0 && argument.IndexOfAny(new[] { ' ', '\t', '\n', '\v', '"' }) < 0)
        {
            return argument;
        }

        var result = new StringBuilder("\"");
        var backslashes = 0;
        foreach (var character in argument)
        {
            if (character == '\\')
            {
                backslashes++;
                continue;
            }

            if (character == '"')
            {
                result.Append('\\', backslashes * 2 + 1).Append('"');
                backslashes = 0;
                continue;
            }

            result.Append('\\', backslashes).Append(character);
            backslashes = 0;
        }

        result.Append('\\', backslashes * 2).Append('"');
        return result.ToString();
    }

    private static void OpenDesktop()
    {
        var cancellation = new System.Threading.CancellationTokenSource();
        System.Threading.Tasks.Task<int> preparation = null;
        Func<System.Threading.Tasks.Task<string>> addressProvider = async () =>
        {
            var port = await System.Threading.Tasks.Task.Run(() => SelectDesktopPort());
            cancellation.Token.ThrowIfCancellationRequested();
            preparation = System.Threading.Tasks.Task.Run(() => PrepareDesktop(cancellation.Token, port));
            ServicePreparation = preparation;
            var address = "http://127.0.0.1:" + port + "/?desktop=1";
            if (Environment.GetEnvironmentVariable("RHINE_PROFILE") == "1" || Environment.GetEnvironmentVariable("RHINE_PROFILE_CAPTURE") == "1")
            {
                address += "&profile=1&scene=archive";
                int stressCount;
                if (int.TryParse(Environment.GetEnvironmentVariable("RHINE_STRESS_LIBRARY"), out stressCount) && stressCount >= 3 && stressCount <= 500) address += "&stress=" + stressCount;
            }
            return address;
        };
        try
        {
            using (var window = new DesktopWindow(addressProvider, Path.Combine(DataRoot, "webview-profile")))
            {
                window.FormClosed += (sender, args) => cancellation.Cancel();
                Application.Run(window);
            }
        }
        finally
        {
            cancellation.Cancel();
            try { if (preparation != null) preparation.Wait(5000); } catch { }
            if (startedProcessId > 0) { try { Process.GetProcessById(startedProcessId).Kill(); } catch { } }
            cancellation.Dispose();
        }
    }

    private static string DesktopUiIdentity()
    {
        using (var stream = typeof(Program).Assembly.GetManifestResourceStream("SoundScapeUI.sha256"))
        using (var reader = new StreamReader(stream)) return reader.ReadToEnd().Trim();
    }

    private static bool DesktopUiReady()
    {
        var marker = Path.Combine(AppRoot, ".desktop-ui-ready");
        return File.Exists(marker) && File.ReadAllText(marker, Encoding.UTF8).Trim() == DesktopUiIdentity();
    }

    // The UI is embedded independently of the large audio/runtime payload.
    internal static void EnsureDesktopRuntime()
    {
            if (DesktopUiReady()
                && File.Exists(Path.Combine(AppRoot, "dist", "index.html"))
                && File.Exists(Path.Combine(AppRoot, "Microsoft.Web.WebView2.Core.dll"))
                && File.Exists(Path.Combine(AppRoot, "Microsoft.Web.WebView2.WinForms.dll"))
                && File.Exists(Path.Combine(AppRoot, "WebView2Loader.dll")))
            { SetDllDirectoryW(AppRoot); TraceStartup("desktop-ui-cached"); return; }

        Directory.CreateDirectory(AppRoot);
        using (var resource = typeof(Program).Assembly.GetManifestResourceStream("SoundScapeUI.zip"))
        using (var archive = new ZipArchive(resource, ZipArchiveMode.Read))
        {
            var root = Path.GetFullPath(AppRoot).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            foreach (var entry in archive.Entries)
            {
                var file = Path.GetFullPath(Path.Combine(AppRoot, entry.FullName.Replace('/', Path.DirectorySeparatorChar)));
                if (!file.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("界面资源包含无效路径。");
                if (entry.FullName.EndsWith("/", StringComparison.Ordinal)) { Directory.CreateDirectory(file); continue; }
                if (PayloadEntryMatches(entry, file)) continue;
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                using (var input = entry.Open())
                using (var output = new FileStream(file, FileMode.Create, FileAccess.Write, FileShare.None)) input.CopyTo(output);
            }
        }
        File.WriteAllText(Path.Combine(AppRoot, ".desktop-ui-ready"), DesktopUiIdentity(), Encoding.UTF8);
        SetDllDirectoryW(AppRoot);
        TraceStartup("desktop-ui-ready");
    }

    private static bool PayloadEntryMatches(ZipArchiveEntry entry, string file)
    {
        if (!File.Exists(file) || new FileInfo(file).Length != entry.Length) return false;
        using (var sha = System.Security.Cryptography.SHA256.Create())
        using (var input = entry.Open())
        using (var existing = File.OpenRead(file))
            return Convert.ToBase64String(sha.ComputeHash(input)) == Convert.ToBase64String(sha.ComputeHash(existing));
    }

    private static Stream OpenPayloadStream()
    {
        var embedded = typeof(Program).Assembly.GetManifestResourceStream("SoundScapePayload.zip");
        if (embedded != null) return embedded;
        var file = Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), "SOUNDSCAPE.resources");
        if (!File.Exists(file)) throw new FileNotFoundException("缺少 SOUNDSCAPE.resources，请保留应用文件夹完整。", file);
        var stream = File.OpenRead(file);
        try
        {
            string expected;
            using (var identity = typeof(Program).Assembly.GetManifestResourceStream("SoundScapePayload.sha256"))
            using (var reader = new StreamReader(identity)) expected = reader.ReadToEnd().Trim();
            using (var sha = System.Security.Cryptography.SHA256.Create())
            {
                var actual = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
                if (actual != expected) throw new InvalidDataException("应用资源校验失败，请重新解压完整应用包。");
            }
            stream.Position = 0;
            return stream;
        }
        catch { stream.Dispose(); throw; }
    }

    private static void ConfigureDpiAwareness()
    {
        try
        {
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
        }
        catch (EntryPointNotFoundException) { }
        catch (DllNotFoundException) { }
        try { SetProcessDPIAware(); }
        catch (EntryPointNotFoundException) { }
        catch (DllNotFoundException) { }
    }

    private static string ReadLogTail(string path)
    {
        try
        {
            var text = File.ReadAllText(path, Encoding.UTF8);
            return text.Length <= 5000 ? text : text.Substring(text.Length - 5000);
        }
        catch
        {
            return "尚无服务日志。";
        }
    }

    private static void ThreadSleep(int milliseconds)
    {
        System.Threading.Thread.Sleep(milliseconds);
    }

    private static void ShowMessage(string message, string title)
    {
        MessageBoxW(IntPtr.Zero, message, title, 0x00000010 | 0x00040000);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SecurityAttributes
    {
        public int Length;
        public IntPtr SecurityDescriptor;
        [MarshalAs(UnmanagedType.Bool)] public bool InheritHandle;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo
    {
        public int Size;
        public string Reserved;
        public string Desktop;
        public string Title;
        public int X;
        public int Y;
        public int XSize;
        public int YSize;
        public int XCountChars;
        public int YCountChars;
        public int FillAttribute;
        public uint Flags;
        public ushort ShowWindow;
        public ushort Reserved2Count;
        public IntPtr Reserved2;
        public IntPtr StandardInput;
        public IntPtr StandardOutput;
        public IntPtr StandardError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        public IntPtr Process;
        public IntPtr Thread;
        public uint ProcessId;
        public uint ThreadId;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateFileW(string fileName, uint desiredAccess, uint shareMode,
        ref SecurityAttributes securityAttributes, uint creationDisposition, uint flagsAndAttributes,
        IntPtr templateFile);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CreateProcessW(string applicationName, StringBuilder commandLine,
        IntPtr processAttributes, IntPtr threadAttributes, [MarshalAs(UnmanagedType.Bool)] bool inheritHandles,
        uint creationFlags, IntPtr environment, string currentDirectory, ref StartupInfo startupInfo,
        out ProcessInformation processInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetDllDirectoryW(string path);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int MessageBoxW(IntPtr window, string text, string caption, uint type);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetProcessDPIAware();
}

internal sealed class DesktopWindow : Form
{
    // Keep the initial Form independent of WebView2 assembly loading. The
    // bridge, payload verification and browser are prepared after first paint.
    private Control browserControl;
    private bool browserRevealed;
    private WebView2 browser { get { return (WebView2)browserControl; } }
    private readonly List<Stream> shellResponses = new List<Stream>();
    private readonly Dictionary<string, byte[]> shellAssetBytes = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
    private string address;
    private readonly string profile;
    private readonly bool profileCapture;
    private readonly string profileCapturePath;
    private bool profileCaptureStarted;
    private int responseDiagnosticsCount;
    private Rectangle windowedBounds;
    private FormBorderStyle windowedBorderStyle;
    private FormWindowState windowedState;
    private bool fullscreen;
    private System.Threading.RegisteredWaitHandle activationWait;
    private FormWindowState activationRestoreState;

    public DesktopWindow(Func<System.Threading.Tasks.Task<string>> addressProvider, string profile)
    {
        this.profile = profile;
        profileCapture = Environment.GetEnvironmentVariable("RHINE_PROFILE_CAPTURE") == "1";
        profileCapturePath = Path.Combine(profile, "profile-capture.jsonl");
        Text = "SOUNDSCAPE";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        if (profileCapture && Environment.GetEnvironmentVariable("RHINE_PROFILE_WINDOWED") == "1")
        {
            var requestedWidth = ReadProfileDimension("RHINE_PROFILE_WIDTH", 1280, 480, 3840);
            var requestedHeight = ReadProfileDimension("RHINE_PROFILE_HEIGHT", 800, 360, 2160);
            MinimumSize = new Size(320, 240);
            ClientSize = new Size(requestedWidth, requestedHeight);
            WindowState = FormWindowState.Normal;
        }
        else
        {
            MinimumSize = new Size(960, 640);
            Size = new Size(1440, 900);
            WindowState = FormWindowState.Maximized;
        }
        activationRestoreState = WindowState;
        Resize += (sender, args) => { if (WindowState != FormWindowState.Minimized) activationRestoreState = WindowState; };
        FormClosed += (sender, args) => { if (activationWait != null) activationWait.Unregister(null); foreach (var stream in shellResponses) stream.Dispose(); };
        KeyPreview = true;
        KeyDown += (sender, args) =>
        {
            if (args.KeyCode != Keys.F11) return;
            args.Handled = true;
            ToggleFullscreen();
        };
        BackColor = Color.FromArgb(234, 229, 225);
        // Reveal only the actual, interactive UI. No empty native placeholder.
        Opacity = 0;
        Shown += async (sender, args) =>
        {
            Program.TraceStartup("desktop-window-created");
            if (Program.ActivationSignal != null)
                activationWait = System.Threading.ThreadPool.RegisterWaitForSingleObject(
                    Program.ActivationSignal, (ignored, timedOut) =>
                    {
                        if (IsDisposed) return;
                        try { BeginInvoke(new Action(ActivateExistingWindow)); }
                        catch (InvalidOperationException) { /* The window closed during activation. */ }
                    }, null, System.Threading.Timeout.Infinite, false);
            if (Environment.GetEnvironmentVariable("RHINE_FULLSCREEN") == "1") ToggleFullscreen();
            try
            {
                await System.Threading.Tasks.Task.Yield();
                await System.Threading.Tasks.Task.Run(() => Program.EnsureDesktopRuntime());
                if (IsDisposed) return;
                await InitializeBrowserAsync(addressProvider);
            }
            catch (Exception error)
            {
                if (IsDisposed) return;
                Program.RecordStartupFailure(error);
                Opacity = 1;
                MessageBox.Show(this, "播放器启动失败，请重试。\n\n" + error.Message,
                    "SOUNDSCAPE", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        };
    }

    // Separate method: its WebView2 references must only be JIT-resolved once
    // the asynchronously prepared bridge is available.
    private async System.Threading.Tasks.Task InitializeBrowserAsync(Func<System.Threading.Tasks.Task<string>> addressProvider)
    {
                browserControl = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
                Controls.Add(browserControl);
                Program.TraceStartup("browser-control-created");
                var addressTask = addressProvider();
                Directory.CreateDirectory(profile);
                var environmentOptions = new CoreWebView2EnvironmentOptions();
                var diagnosticArguments = Environment.GetEnvironmentVariable("RHINE_WEBVIEW2_DIAGNOSTIC_ARGUMENTS");
                if (profileCapture && !string.IsNullOrWhiteSpace(diagnosticArguments))
                    environmentOptions.AdditionalBrowserArguments = diagnosticArguments;
                var environment = await CoreWebView2Environment.CreateAsync(null, profile, environmentOptions);
                Program.TraceStartup("browser-environment-ready");
                await browser.EnsureCoreWebView2Async(environment);
                Program.TraceStartup("browser-core-ready");
                address = await addressTask;
                if (IsDisposed) return;
                Program.TraceStartup("webview-and-ui-ready");
                // Serve the real, built app at its existing loopback origin,
                // independently of Node startup. API/audio stay on the service.
                browser.CoreWebView2.AddWebResourceRequestedFilter(address.Split('?')[0] + "*", CoreWebView2WebResourceContext.All);
                browser.CoreWebView2.WebResourceRequested += ServeDesktopAsset;
                await browser.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                    "window.soundscapeDesktopService = new Promise((resolve,reject)=>{" +
                    "chrome.webview.addEventListener('message',e=>{" +
                    "if(e.data?.type==='soundscape-service-ready')resolve();" +
                    "if(e.data?.type==='soundscape-service-error')reject(new Error(e.data.message));});});" +
                    "window.soundscapeDesktopService.catch(()=>{});");
                browser.CoreWebView2.NavigationCompleted += async (source, navigation) =>
                {
                    if (!navigation.IsSuccess || IsDisposed) return;
                    try
                    {
                        for (var attempt = 0; attempt < 200 && !IsDisposed; attempt++)
                        {
                            var mounted = await browser.CoreWebView2.ExecuteScriptAsync("Boolean(document.querySelector('.soundscape .sidebar'))");
                            if (mounted == "true") { RevealBrowser(); return; }
                            await System.Threading.Tasks.Task.Delay(25);
                        }
                        if (!IsDisposed) throw new InvalidOperationException("应用界面未能完成加载，请重新启动。");
                    }
                    catch (Exception error)
                    {
                        if (IsDisposed) return;
                        Program.RecordStartupFailure(error);
                        MessageBox.Show(this, error.Message, "SOUNDSCAPE", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }
                };

                browser.CoreWebView2.WebMessageReceived += async (webMessageSender, message) => {
                    Uri origin;
                    if (!Uri.TryCreate(message.Source, UriKind.Absolute, out origin) || !origin.IsLoopback || origin.Port != new Uri(browser.Source.ToString()).Port) return;
                    try {
                        var value = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(message.WebMessageAsJson);
                        if (value != null && value.ContainsKey("type") && Convert.ToString(value["type"]) == "soundscape-shell-ready")
                        {
                            RevealBrowser();
                            Program.TraceStartup("app-shell-painted-before-library");
                            NotifyServiceState();
                            await CaptureStartupShellAsync();
                            return;
                        }
                        if (value != null && value.ContainsKey("type") && Convert.ToString(value["type"]) == "soundscape-library-ready")
                        {
                            Program.TraceStartup("library-ready-after-shell");
                            return;
                        }
                        if (value == null || !value.ContainsKey("type") || Convert.ToString(value["type"]) != "pick-music-folder") return;
                        BeginInvoke(new Action(() => {
                            try {
                                using (var dialog = new FolderBrowserDialog()) {
                                    dialog.Description = "选择音乐文件夹";
                                    dialog.ShowNewFolderButton = false;
                                    if (dialog.ShowDialog(this) == DialogResult.OK)
                                        browser.CoreWebView2.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new { type = "music-folder-picked", path = dialog.SelectedPath }));
                                }
                            } catch (Exception error) {
                                browser.CoreWebView2.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new { type = "music-folder-picker-error", message = error.Message }));
                            }
                        }));
                    } catch (Exception) { }
                };
                browser.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                browser.CoreWebView2.Settings.AreDevToolsEnabled = false;
                if (profileCapture)
                {
                    WriteProfileCapture("webview-initialized", new Dictionary<string, object>
                    {
                        { "browserVersion", browser.CoreWebView2.Environment.BrowserVersionString },
                        { "diagnosticArguments", diagnosticArguments ?? "" },
                        { "windowedProfile", Environment.GetEnvironmentVariable("RHINE_PROFILE_WINDOWED") == "1" }
                    });
                    browser.CoreWebView2.NavigationStarting += (source, navigation) =>
                    {
                        WriteProfileCapture("navigation-starting", new Dictionary<string, object>
                        {
                            { "uri", navigation.Uri },
                            { "isRedirected", navigation.IsRedirected },
                            { "navigationKind", navigation.NavigationKind.ToString() }
                        });
                    };
                    browser.CoreWebView2.WebResourceResponseReceived += (source, resource) =>
                    {
                        if (responseDiagnosticsCount >= 40 ||
                            !resource.Request.Uri.StartsWith(new Uri(address).GetLeftPart(UriPartial.Authority), StringComparison.OrdinalIgnoreCase)) return;
                        responseDiagnosticsCount++;
                        WriteProfileCapture("resource-response", new Dictionary<string, object>
                        {
                            { "uri", resource.Request.Uri },
                            { "statusCode", resource.Response.StatusCode },
                            { "reason", resource.Response.ReasonPhrase }
                        });
                    };
                    browser.CoreWebView2.ProcessFailed += (source, failure) =>
                    {
                        WriteProfileCapture("webview-process-failed", new Dictionary<string, object>
                        {
                            { "kind", failure.ProcessFailedKind.ToString() },
                            { "reason", failure.Reason.ToString() },
                            { "exitCode", failure.ExitCode },
                            { "failureSourceModulePath", failure.FailureSourceModulePath },
                            { "processDescription", failure.ProcessDescription }
                        });
                    };
                    browser.CoreWebView2.NavigationCompleted += async (source, navigation) =>
                    {
                        WriteProfileCapture("navigation-completed", new Dictionary<string, object>
                        {
                            { "isSuccess", navigation.IsSuccess },
                            { "webErrorStatus", navigation.WebErrorStatus.ToString() },
                            { "httpStatusCode", navigation.HttpStatusCode },
                            { "navigationId", navigation.NavigationId },
                            { "source", browser.Source == null ? null : browser.Source.AbsoluteUri }
                        });
                        if (profileCaptureStarted || !navigation.IsSuccess) return;
                        profileCaptureStarted = true;
                        await CaptureProfileAsync();
                    };
                }
                browser.CoreWebView2.NewWindowRequested += (source, request) =>
                {
                    request.Handled = true;
                    Uri uri;
                    if (Uri.TryCreate(request.Uri, UriKind.Absolute, out uri)
                        && (uri.Scheme == "http" || uri.Scheme == "https"))
                    {
                        if (uri.GetLeftPart(UriPartial.Authority) == new Uri(address).GetLeftPart(UriPartial.Authority))
                            browser.Source = uri;
                        else
                            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
                    }
                };
                browser.Source = new Uri(address);
                try { await Program.ServicePreparation; }
                catch { /* Report through the app's existing library error UI. */ }
                if (!IsDisposed) { Program.TraceStartup("desktop-service-settled"); NotifyServiceState(); }
    }

    private void NotifyServiceState()
    {
        var task = Program.ServicePreparation;
        if (IsDisposed || task == null || !task.IsCompleted) return;
        var message = task.IsCanceled ? "音乐服务准备已取消" : task.IsFaulted ? task.Exception.GetBaseException().Message : null;
        browser.CoreWebView2.PostWebMessageAsJson(new JavaScriptSerializer().Serialize(new {
            type = message == null ? "soundscape-service-ready" : "soundscape-service-error", message
        }));
    }

    private void ServeDesktopAsset(object sender, CoreWebView2WebResourceRequestedEventArgs request)
    {
        try { ServeDesktopAssetCore(request); }
        catch (Exception) { request.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(null, 400, "Bad Request", "Content-Type: text/plain"); }
    }

    private void ServeDesktopAssetCore(CoreWebView2WebResourceRequestedEventArgs request)
    {
        var uri = new Uri(request.Request.Uri);
        if (uri.GetLeftPart(UriPartial.Authority) != new Uri(address).GetLeftPart(UriPartial.Authority)) return;
        var route = Uri.UnescapeDataString(uri.AbsolutePath);
        if (route.StartsWith("/api/", StringComparison.Ordinal)) return;
        if (request.Request.Method != "GET" && request.Request.Method != "HEAD") return;
        var root = Path.GetFullPath(Program.DesktopAssets).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var file = Path.GetFullPath(Path.Combine(root, route == "/" ? "index.html" : route.TrimStart('/').Replace('/', Path.DirectorySeparatorChar)));
        if (!file.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !File.Exists(file))
        {
            request.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(null, 404, "Not Found", "Content-Type: text/plain");
            return;
        }
        // Reject junctions and symbolic links all the way to the asset root.
        for (var cursor = file; cursor.Length >= root.TrimEnd(Path.DirectorySeparatorChar).Length; cursor = Path.GetDirectoryName(cursor))
        {
            if ((File.GetAttributes(cursor) & FileAttributes.ReparsePoint) != 0)
            {
                request.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(null, 403, "Forbidden", "Content-Type: text/plain");
                return;
            }
        }
        var extension = Path.GetExtension(file).ToLowerInvariant();
        var mime = extension == ".html" ? "text/html; charset=utf-8" : extension == ".js" ? "text/javascript; charset=utf-8" : extension == ".css" ? "text/css; charset=utf-8" : extension == ".svg" ? "image/svg+xml" : extension == ".png" ? "image/png" : extension == ".woff2" ? "font/woff2" : extension == ".webmanifest" || extension == ".json" ? "application/json" : "application/octet-stream";
        if (extension == ".pdf") mime = "application/pdf";
        if (extension == ".ico") mime = "image/x-icon";
        if (extension == ".jpg" || extension == ".jpeg") mime = "image/jpeg";
        if (extension == ".ogg") mime = "audio/ogg";
        if (extension == ".wav") mime = "audio/wav";
        if (extension == ".mp3") mime = "audio/mpeg";
        byte[] bytes;
        if (!shellAssetBytes.TryGetValue(file, out bytes)) { bytes = File.ReadAllBytes(file); shellAssetBytes.Add(file, bytes); }
        var stream = new MemoryStream(request.Request.Method == "HEAD" ? new byte[0] : bytes, false);
        shellResponses.Add(stream);
        request.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(stream, 200, "OK", "Content-Type: " + mime + "\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: same-origin");
    }

    private async System.Threading.Tasks.Task CaptureStartupShellAsync()
    {
        var trace = Environment.GetEnvironmentVariable("RHINE_STARTUP_TRACE");
        if (string.IsNullOrWhiteSpace(trace)) return;
        try
        {
            var pending = Program.ServicePreparation != null && !Program.ServicePreparation.IsCompleted;
            var snapshot = await browser.ExecuteScriptAsync("JSON.stringify({sidebar:!!document.querySelector('.sidebar')?.getBoundingClientRect().width,navigation:document.querySelectorAll('.sidebar [data-route]').length,search:!!document.querySelector('#search')?.getBoundingClientRect().width,transport:!!document.querySelector('.mini-player .transport')?.getBoundingClientRect().width,loading:!!document.querySelector('.library-loading'),backendPending:" + (pending ? "true" : "false") + "})");
            File.WriteAllText(trace + ".shell.json", new JavaScriptSerializer().Deserialize<string>(snapshot), Encoding.UTF8);
            using (var file = File.Create(trace + ".shell.png")) await browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
        }
        catch (Exception error) { Program.TraceStartup("startup-capture-failed:" + error.Message); }
    }

    private void RevealBrowser()
    {
        if (IsDisposed || browserRevealed) return;
        browserRevealed = true;
        browserControl.BringToFront();
        Opacity = 1;
        Program.TraceStartup("desktop-window-shown");
        Program.TraceStartup("app-shell-revealed");
    }

    private void ActivateExistingWindow()
    {
        if (IsDisposed) return;
        if (WindowState == FormWindowState.Minimized) WindowState = activationRestoreState;
        Show();
        BringToFront();
        Activate();
    }

    private async System.Threading.Tasks.Task CaptureProfileAsync()
    {
        try
        {
            Directory.CreateDirectory(profile);
            WriteProfileCapture("capture-started", null);
            var rendererReady = false;
            for (var attempt = 0; attempt < 120; attempt++)
            {
                var response = await EvaluateProfileAsync(
                    "Boolean(window.rhineMusic && window.rhineMusic.debug && window.rhineMusic.debug().ready)");
                rendererReady = ReadScriptValue(response) as bool? == true;
                if (rendererReady) break;
                await System.Threading.Tasks.Task.Delay(250);
            }

            if (rendererReady)
            {
                var activateDemo = await EvaluateProfileAsync(
                    "(function(){if(window.rhineMusic&&window.rhineMusic.selectedAlbum)return true;" +
                    "var button=document.querySelector('#music-empty [data-action=\"demo\"]');" +
                    "if(!button)return false;button.click();return true;})()");
                WriteProfileCapture("demo-activation", activateDemo);
                rendererReady = ReadScriptValue(activateDemo) as bool? == true;
            }

            var musicSceneReady = false;
            for (var attempt = 0; attempt < 120 && rendererReady; attempt++)
            {
                var response = await EvaluateProfileAsync(
                    "Boolean(window.rhineMusic && window.rhineMusic.selectedAlbum && " +
                    "window.rhineMusic.presentation && window.rhineMusic.presentation.archiveReady)");
                musicSceneReady = ReadScriptValue(response) as bool? == true;
                if (musicSceneReady) break;
                await System.Threading.Tasks.Task.Delay(500);
            }
            rendererReady = musicSceneReady;

            var requestedTheme = Environment.GetEnvironmentVariable("RHINE_PROFILE_THEME");
            if (profileCapture && (requestedTheme == "day" || requestedTheme == "dusk" || requestedTheme == "night"))
            {
                var serializedTheme = new JavaScriptSerializer().Serialize(requestedTheme);
                var themeApplied = await EvaluateProfileAsync(
                    "(function(){const theme=" + serializedTheme + ";" +
                    "const button=document.querySelector('button[data-theme=\"'+theme+'\"]');" +
                    "if(!button)return false;button.click();return true;})()");
                WriteProfileCapture("theme-selected", new Dictionary<string, object>
                {
                    { "theme", requestedTheme },
                    { "applied", ReadScriptValue(themeApplied) as bool? == true }
                });
                await System.Threading.Tasks.Task.Delay(750);
            }

            const string snapshot = "JSON.stringify((function() { " +
                "const host=document.querySelector('#three-scene'); const canvas=host&&host.querySelector('canvas'); " +
                "const app=window.rhineMusic&&window.rhineMusic.profile?window.rhineMusic.profile():{}; " +
                "const profile=app.renderer||{}; const scene=app.scene||{}; " +
                "const view=window.rhineMusic&&window.rhineMusic.presentation||{}; " +
                "return {timestamp:new Date().toISOString(),ready:Boolean(window.rhineMusic&&window.rhineMusic.debug&&window.rhineMusic.debug().ready), " +
                "prerender:window.rhineMusic&&window.rhineMusic.prerenderStatus?window.rhineMusic.prerenderStatus():null,sceneUpdateCalls:window.__rhineSceneUpdates||0, " +
                "appVersion:app.version||null, album:window.rhineMusic&&window.rhineMusic.selectedAlbum?window.rhineMusic.selectedAlbum.id:null, " +
                "libraryAlbums:window.rhineMusic&&window.rhineMusic.library?window.rhineMusic.library.albums.map(a=>({id:a.id,title:a.title,coverUrl:a.coverUrl,tracks:a.tracks.length})):[], " +
                "presentation:{phase:view.phase||null,archiveReady:view.archiveReady===true,canvasCount:host?host.querySelectorAll('canvas').length:0}, " +
                "viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio,screenWidth:screen.width,screenHeight:screen.height, " +
                "estimatedPhysicalWidth:Math.round(screen.width*devicePixelRatio),estimatedPhysicalHeight:Math.round(screen.height*devicePixelRatio)}, " +
                "canvas:canvas?{width:canvas.width,height:canvas.height,cssWidth:canvas.clientWidth,cssHeight:canvas.clientHeight,quality:host.dataset.renderQuality||null}:null, " +
                "gpu:app.gpuCapability||null, profile:{note:profile.note||null,viewport:profile.viewport||null,gpuTimer:profile.gpuTimer||null,gpuPasses:profile.gpuPasses||{},scenePhases:profile.scenePhases||{}, " +
                "mainThread:profile.mainThread||null,albumSwitches:(profile.albumSwitches||[]).slice(-1)}, " +
                "scene:{loaded:scene.loaded,drawCalls:scene.drawCalls,triangles:scene.triangles,renderer:scene.renderer||null}}; })())";
            WriteProfileCapture("startup", await EvaluateProfileAsync(snapshot));

            var warmupMilliseconds = 5000;
            int requestedWarmupMilliseconds;
            if (int.TryParse(Environment.GetEnvironmentVariable("RHINE_PROFILE_WARMUP_MS"), out requestedWarmupMilliseconds)
                && requestedWarmupMilliseconds >= 0 && requestedWarmupMilliseconds <= 30000)
            {
                warmupMilliseconds = requestedWarmupMilliseconds;
            }
            await System.Threading.Tasks.Task.Delay(warmupMilliseconds);
            WriteProfileCapture("warm-baseline", await EvaluateProfileAsync(snapshot));
            WriteProfileCapture("cover-atlas", await EvaluateProfileAsync(
                "JSON.stringify(window.rhineMusic&&window.rhineMusic.coverDiagnostics?window.rhineMusic.coverDiagnostics():null)"));
            await CapturePreviewAsync("cover-startup.png");

            var switchCount = 6;
            int requestedSwitchCount;
            if (int.TryParse(Environment.GetEnvironmentVariable("RHINE_PROFILE_SWITCHES"), out requestedSwitchCount)
                && requestedSwitchCount >= 1 && requestedSwitchCount <= 6)
            {
                switchCount = requestedSwitchCount;
            }
            for (var index = 0; index < switchCount && rendererReady; index++)
            {
                var click = await EvaluateProfileAsync(
                    "(function(){var button=document.querySelector('.album-stepper [data-action=\"next\"]');" +
                    "if(!button)return false;button.click();return true;})()");
                if (!(ReadScriptValue(click) as bool? == true))
                {
                    WriteProfileCapture("album-switch-control-unavailable", click);
                    break;
                }
                WriteProfileCapture("album-switch-start-" + (index + 1), click);
                await System.Threading.Tasks.Task.Delay(2200);
                WriteProfileCapture("album-switch-" + (index + 1), await EvaluateProfileAsync(snapshot));
                await CapturePreviewAsync("cover-album-" + (index + 1) + ".png");
                await CaptureCoverCpuPreviewAsync("cover-album-" + (index + 1) + "-cpu.png");
            }

            // Capture the actual selected print at the large detail presentation
            // size as well as in the shelf. This makes visual atlas regressions
            // distinguishable from small, distant shelf artwork.
            var openDetail = await EvaluateProfileAsync(
                "(function(){var button=document.querySelector('.open-album');" +
                "if(!button)return false;button.click();return true;})()");
            WriteProfileCapture("cover-detail-open", openDetail);
            if (ReadScriptValue(openDetail) as bool? == true)
            {
                for (var attempt = 0; attempt < 40; attempt++)
                {
                    var detailReady = await EvaluateProfileAsync(
                        "Boolean(window.rhineMusic&&window.rhineMusic.presentation&&" +
                        "window.rhineMusic.presentation.phase==='detail'&&" +
                        "window.rhineMusic.presentation.cameraReady)");
                    if (ReadScriptValue(detailReady) as bool? == true) break;
                    await System.Threading.Tasks.Task.Delay(100);
                }
                await System.Threading.Tasks.Task.Delay(250);
                WriteProfileCapture("cover-detail", await EvaluateProfileAsync(snapshot));
                await CapturePreviewAsync("cover-detail.png");
                var closeDetail = await EvaluateProfileAsync(
                    "(function(){var button=document.querySelector('.music-back');" +
                    "if(!button)return false;button.click();return true;})()");
                WriteProfileCapture("cover-detail-close", closeDetail);
                await System.Threading.Tasks.Task.Delay(1200);
            }
            await CaptureLyricsProfileAsync();
            WriteProfileCapture("capture-complete", null);
        }
        catch (Exception error)
        {
            var record = new Dictionary<string, object>();
            record.Add("capturedAtUtc", DateTime.UtcNow.ToString("o"));
            record.Add("error", error.ToString());
            File.AppendAllText(profileCapturePath, new JavaScriptSerializer().Serialize(record) + Environment.NewLine, Encoding.UTF8);
        }
    }

    private async System.Threading.Tasks.Task<object> EvaluateProfileAsync(string expression)
    {
        var serializer = new JavaScriptSerializer();
        var response = await browser.ExecuteScriptAsync(expression);
        return serializer.DeserializeObject(response);
    }

    private async System.Threading.Tasks.Task CapturePreviewAsync(string fileName)
    {
        try
        {
            var path = Path.Combine(profile, fileName);
            using (var stream = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.Read))
            {
                await browser.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
            }
            WriteProfileCapture("preview-captured", new Dictionary<string, object>
            {
                { "file", path },
                { "width", browser.ClientSize.Width },
                { "height", browser.ClientSize.Height },
            });
        }
        catch (Exception error)
        {
            WriteProfileCapture("preview-capture-failed", error.Message);
        }
    }

    private async System.Threading.Tasks.Task CaptureCoverCpuPreviewAsync(string fileName)
    {
        try
        {
            var response = await EvaluateProfileAsync(
                "window.rhineMusic&&window.rhineMusic.coverPreviewDataUrl?" +
                "window.rhineMusic.coverPreviewDataUrl():null");
            var dataUrl = ReadScriptValue(response) as string;
            var comma = dataUrl == null ? -1 : dataUrl.IndexOf(',');
            if (comma < 0) throw new InvalidOperationException("The selected atlas cover preview is unavailable.");
            var bytes = Convert.FromBase64String(dataUrl.Substring(comma + 1));
            var path = Path.Combine(profile, fileName);
            File.WriteAllBytes(path, bytes);
            WriteProfileCapture("cover-cpu-preview-captured", new Dictionary<string, object>
            {
                { "file", path },
                { "bytes", bytes.Length },
            });
        }
        catch (Exception error)
        {
            WriteProfileCapture("cover-cpu-preview-failed", error.Message);
        }
    }

    private async System.Threading.Tasks.Task CaptureLyricsProfileAsync()
    {
        try
        {
            const string lyricSnapshot = "JSON.stringify((function(){const app=window.rhineMusic||{};const state=app.player||{};" +
                "const stage=document.querySelector('#stage');const dock=document.querySelector('#music-lyric-dock');" +
                "const rect=el=>{if(!el)return null;const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};" +
                "const current=document.querySelector('#music-lyric-current');const next=document.querySelector('#music-lyric-next');" +
                "const active=Array.from(document.querySelectorAll('.lyric-line')).find(row=>row.getAttribute('aria-current')==='true')||null;" +
                "const transportStatus=document.querySelector('#transport-lyric-status');" +
                "return {appVersion:app.profile?app.profile().version:null,track:state.currentTrack?state.currentTrack.title:null," +
                "playing:state.playing,currentTime:state.currentTime,playbackTime:app.playbackTime,transport:state.transport||null," +
                "theme:stage?.dataset.theme||null,layout:stage?.dataset.layout||null,dockHidden:dock?.hidden??true,dockRect:rect(dock)," +
                "transportStatusHidden:transportStatus?.hidden??true,transportStatus:transportStatus?.textContent||'',current:current?.textContent||'',next:next?.textContent||''," +
                "panelActive:active?.textContent||null,panelActiveIndex:active?.dataset.lyricIndex??null," +
                "status:document.querySelector('#lyrics-status')?.textContent||null};})())";

            var selectAlbum = await EvaluateProfileAsync(
                "(function(){const app=window.rhineMusic;const albums=app&&app.library?app.library.albums:[];" +
                "const album=albums.find(a=>a.title==='日光留声')||albums[0];if(!album)return false;" +
                "const index=albums.indexOf(album);const tick=document.querySelector('#album-ticks [data-select=\\\"'+index+'\\\"]');" +
                "if(!tick)return false;tick.click();return album.id;})()");
            var expectedAlbumId = ReadScriptValue(selectAlbum) as string;
            var albumSelected = false;
            if (!string.IsNullOrEmpty(expectedAlbumId))
            {
                var serializedAlbumId = new JavaScriptSerializer().Serialize(expectedAlbumId);
                for (var attempt = 0; attempt < 40; attempt++)
                {
                    var selected = await EvaluateProfileAsync(
                        "(function(){const app=window.rhineMusic;return Boolean(app&&app.selectedAlbum&&" +
                        "app.selectedAlbum.id===" + serializedAlbumId + ");})()");
                    if (ReadScriptValue(selected) as bool? == true)
                    {
                        albumSelected = true;
                        break;
                    }
                    await System.Threading.Tasks.Task.Delay(100);
                }
            }
            WriteProfileCapture("lyrics-album-selected", new Dictionary<string, object>
            {
                { "expectedAlbumId", expectedAlbumId },
                { "selected", albumSelected }
            });
            if (!albumSelected)
            {
                WriteProfileCapture("lyrics-test-skipped", "隔离曲库中没有可选择的本地专辑。");
                return;
            }
            var openAlbum = await EvaluateProfileAsync(
                "(function(){const button=document.querySelector('.open-album');if(!button)return false;button.click();return true;})()");
            if (!(ReadScriptValue(openAlbum) as bool? == true))
            {
                WriteProfileCapture("lyrics-test-skipped", "专辑详情入口不可用。");
                return;
            }
            var trackRowsReady = false;
            for (var attempt = 0; attempt < 60; attempt++)
            {
                var rowsReady = await EvaluateProfileAsync(
                    "(function(){const app=window.rhineMusic;const track=app&&app.selectedAlbum&&app.selectedAlbum.tracks[0];" +
                    "return Boolean(track&&!track.offline&&Array.from(document.querySelectorAll('.track-row')).some(row=>row.dataset.track===track.id));})()");
                if (ReadScriptValue(rowsReady) as bool? == true)
                {
                    trackRowsReady = true;
                    break;
                }
                await System.Threading.Tasks.Task.Delay(100);
            }
            WriteProfileCapture("lyrics-track-rows-ready", trackRowsReady);
            if (!trackRowsReady)
            {
                WriteProfileCapture("lyrics-test-skipped", "专辑详情动画结束后仍未找到可播放的隔离 WAV 曲目行。");
                return;
            }
            var playTrack = await EvaluateProfileAsync(
                "(function(){const app=window.rhineMusic;const track=app.selectedAlbum&&app.selectedAlbum.tracks[0];" +
                "const row=track&&Array.from(document.querySelectorAll('.track-row')).find(item=>item.dataset.track===track.id);" +
                "if(!track||track.offline||!row)return false;row.click();return true;})()");
            if (!(ReadScriptValue(playTrack) as bool? == true))
            {
                WriteProfileCapture("lyrics-test-skipped", "未找到可播放的隔离 WAV 曲目行。");
                return;
            }
            await System.Threading.Tasks.Task.Delay(2700);
            WriteProfileCapture("lyrics-playing", await EvaluateProfileAsync(lyricSnapshot));
            await CapturePreviewAsync("lyrics-playing.png");

            await EvaluateProfileAsync(
                "(function(){const button=document.querySelector('.music-back');if(!button)return false;button.click();return true;})()");
            await System.Threading.Tasks.Task.Delay(1400);
            WriteProfileCapture("lyrics-playing-browse", await EvaluateProfileAsync(lyricSnapshot));
            await CapturePreviewAsync("lyrics-playing-browse.png");

            var reopenAlbum = await EvaluateProfileAsync(
                "(function(){const button=document.querySelector('.open-album');if(!button)return false;button.click();return true;})()");
            if (ReadScriptValue(reopenAlbum) as bool? == true)
            {
                for (var attempt = 0; attempt < 40; attempt++)
                {
                    var detailReady = await EvaluateProfileAsync(
                        "Boolean(window.rhineMusic&&window.rhineMusic.presentation&&" +
                        "window.rhineMusic.presentation.phase==='detail'&&" +
                        "window.rhineMusic.presentation.cameraReady)");
                    if (ReadScriptValue(detailReady) as bool? == true) break;
                    await System.Threading.Tasks.Task.Delay(100);
                }
                await System.Threading.Tasks.Task.Delay(250);
            }
            else
            {
                WriteProfileCapture("lyrics-detail-reopen-failed", reopenAlbum);
                return;
            }

            await EvaluateProfileAsync("(function(){const button=document.querySelector('#play-pause');if(!button)return false;button.click();return true;})()");
            await System.Threading.Tasks.Task.Delay(350);
            WriteProfileCapture("lyrics-paused", await EvaluateProfileAsync(lyricSnapshot));

            await EvaluateProfileAsync("(function(){const button=document.querySelector('#music-lyric-dock [data-action=\\\"lyrics-panel\\\"]');if(!button)return false;button.click();return true;})()");
            await System.Threading.Tasks.Task.Delay(350);
            var seek = await EvaluateProfileAsync(
                "(function(){const input=document.querySelector('#lyrics-seek');if(!input)return false;" +
                "input.value='5.5';input.dispatchEvent(new Event('input',{bubbles:true}));" +
                "input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()");
            WriteProfileCapture("lyrics-seek-control", seek);
            await System.Threading.Tasks.Task.Delay(150);
            WriteProfileCapture("lyrics-seek-panel", await EvaluateProfileAsync(lyricSnapshot));
            await CapturePreviewAsync("lyrics-seek-panel.png");
            await EvaluateProfileAsync("(function(){const button=document.querySelector('[data-action=\\\"close-panel\\\"]');if(button)button.click();return true;})()");
            await System.Threading.Tasks.Task.Delay(350);
            WriteProfileCapture("lyrics-seek-main", await EvaluateProfileAsync(lyricSnapshot));
            await CapturePreviewAsync("lyrics-seek-main.png");

            await EvaluateProfileAsync("(function(){const button=document.querySelector('#stop-playback');if(!button)return false;button.click();return true;})()");
            await System.Threading.Tasks.Task.Delay(350);
            WriteProfileCapture("lyrics-stopped", await EvaluateProfileAsync(lyricSnapshot));
            await CapturePreviewAsync("lyrics-stopped.png");

            var nextTrack = await EvaluateProfileAsync(
                "(function(){const app=window.rhineMusic;const tracks=app.selectedAlbum?app.selectedAlbum.tracks:[];" +
                "const track=tracks.find(item=>item.id!==app.player.currentTrack?.id);" +
                "const row=track&&Array.from(document.querySelectorAll('.track-row')).find(item=>item.dataset.track===track.id);" +
                "if(!track||!row)return false;row.click();return true;})()");
            if (ReadScriptValue(nextTrack) as bool? == true)
            {
                await System.Threading.Tasks.Task.Delay(800);
                WriteProfileCapture("lyrics-no-lrc-track", await EvaluateProfileAsync(lyricSnapshot));
                await CapturePreviewAsync("lyrics-no-lrc-track.png");
            }
        }
        catch (Exception error)
        {
            WriteProfileCapture("lyrics-test-failed", error.ToString());
        }
    }

    private static int ReadProfileDimension(string name, int fallback, int minimum, int maximum)
    {
        int value;
        if (!int.TryParse(Environment.GetEnvironmentVariable(name), out value)) return fallback;
        return Math.Max(minimum, Math.Min(maximum, value));
    }

    private static object ReadScriptValue(object response)
    {
        var root = response as Dictionary<string, object>;
        if (root == null) return response;
        var commandResult = root["result"] as Dictionary<string, object>;
        var remoteObject = commandResult == null ? null : commandResult["result"] as Dictionary<string, object>;
        object value;
        return remoteObject != null && remoteObject.TryGetValue("value", out value) ? value : null;
    }

    private void WriteProfileCapture(string stage, object response)
    {
        var record = new Dictionary<string, object>();
        record.Add("capturedAtUtc", DateTime.UtcNow.ToString("o"));
        record.Add("qpcMilliseconds", Stopwatch.GetTimestamp() * 1000.0 / Stopwatch.Frequency);
        record.Add("stage", stage);
        record.Add("monitorBoundsPx", Screen.FromControl(this).Bounds.ToString());
        record.Add("windowClientPx", browser.ClientSize.ToString());
        record.Add("displayFrameMeasurement", "This log contains WebView2 and WebGL metrics; measure genuinely displayed frames externally with PresentMon or ETW.");
        if (response != null) record.Add("devToolsResponse", response);
        File.AppendAllText(profileCapturePath, new JavaScriptSerializer().Serialize(record) + Environment.NewLine, Encoding.UTF8);
    }

    private void ToggleFullscreen()
    {
        if (!fullscreen)
        {
            windowedBorderStyle = FormBorderStyle;
            windowedBounds = Bounds;
            windowedState = WindowState;
            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Normal;
            Bounds = Screen.FromControl(this).Bounds;
            fullscreen = true;
            return;
        }

        FormBorderStyle = windowedBorderStyle;
        WindowState = FormWindowState.Normal;
        Bounds = windowedBounds;
        WindowState = windowedState;
        fullscreen = false;
    }

}

