using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

namespace OpenWriteStudio
{
    internal sealed class LaunchError : Exception
    {
        internal LaunchError(string message) : base(message) { }
    }

    // Both processes belong to one non-inheritable job. Windows also closes it
    // if the UI exits unexpectedly, so descendants cannot retain the ports.
    internal sealed class ServiceJob : SafeHandleZeroOrMinusOneIsInvalid
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct JobLimits
        {
            internal long ProcessTime, JobTime;
            internal uint Flags;
            internal UIntPtr MinimumWorkingSet, MaximumWorkingSet;
            internal uint ActiveProcesses;
            internal UIntPtr Affinity;
            internal uint Priority, SchedulingClass;
            internal ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
            internal UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
        }

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetInformationJobObject(ServiceJob job, int kind, ref JobLimits info, int size);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(ServiceJob job, IntPtr process);
        [DllImport("kernel32.dll")]
        private static extern bool CloseHandle(IntPtr h);

        internal ServiceJob() : base(true)
        {
            SetHandle(CreateJobObject(IntPtr.Zero, null));
            if (IsInvalid) throw new Win32Exception();
            var limits = new JobLimits { Flags = 0x2000 }; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if (!SetInformationJobObject(this, 9, ref limits, Marshal.SizeOf(limits)))
            {
                var error = new Win32Exception();
                Dispose();
                throw error;
            }
        }

        internal void Add(Process process)
        {
            if (!AssignProcessToJobObject(this, process.Handle)) throw new Win32Exception();
        }

        protected override bool ReleaseHandle() { return CloseHandle(handle); }
    }

    internal static class Listeners
    {
        [DllImport("iphlpapi.dll")]
        private static extern uint GetExtendedTcpTable(
            IntPtr table, ref int size, bool ordered, int addressFamily, int tableClass, int reserved);

        internal static bool OwnsBoth(int api, int runtime)
        {
            // IPv4 TCP_TABLE_OWNER_PID_LISTENER. A row contains six DWORDs.
            // No health request is sent until both exact loopback owners match.
            int size = 0;
            for (int attempt = 0; attempt < 4; attempt++)
            {
                IntPtr table = size == 0 ? IntPtr.Zero : Marshal.AllocHGlobal(size);
                try
                {
                    uint rc = GetExtendedTcpTable(table, ref size, false, 2, 3, 0);
                    if (rc == 122) continue; // ERROR_INSUFFICIENT_BUFFER, including first call
                    if (rc != 0) throw new Win32Exception((int)rc);
                    if (table == IntPtr.Zero) return false;
                    bool apiReady = false, runtimeReady = false;
                    int count = Marshal.ReadInt32(table);
                    for (int n = 0, row = 4; n < count; ++n, row += 24)
                    {
                        int port = (ushort)IPAddress.NetworkToHostOrder(Marshal.ReadInt16(table, row + 8));
                        if (port != DesktopServices.ApiPort && port != DesktopServices.RuntimePort) continue;
                        int owner = Marshal.ReadInt32(table, row + 20);
                        int address = Marshal.ReadInt32(table, row + 4);
                        if (owner != (port == DesktopServices.ApiPort ? api : runtime))
                        {
                            if (address == 0 || address == 0x0100007f)
                                throw new LaunchError("端口 " + port + " 已被其他程序使用。请关闭占用它的程序后重新打开。");
                            continue;
                        }
                        if (address != 0x0100007f)
                            throw new LaunchError("本地服务的监听地址不正确。请检查安装包。");
                        if (port == DesktopServices.ApiPort) apiReady = true;
                        else runtimeReady = true;
                    }
                    return apiReady && runtimeReady;
                }
                finally { if (table != IntPtr.Zero) Marshal.FreeHGlobal(table); }
            }
            throw new LaunchError("暂时无法检查本机端口。请重新打开。");
        }
    }

    internal sealed class DesktopServices : IDisposable
    {
        // Integration tests run alongside an author's open window. Never share
        // its activation event, process lock, service ports or data directory.
        internal static readonly bool TestInstance =
            Environment.GetEnvironmentVariable("OPENWRITE_ISOLATED_DEV") == "1" &&
            !String.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("TIANQI_DESKTOP_HOME"));
        internal static readonly int ApiPort = TestInstance ? 32401 : 32301;
        internal static readonly int RuntimePort = TestInstance ? 32402 : 32302;
        internal static readonly string Origin = "http://127.0.0.1:" + ApiPort.ToString();
        private static readonly string BaseDir = AppDomain.CurrentDomain.BaseDirectory;
        private Process api, runtime;
        private ServiceJob job;
        internal readonly string Home;

        internal DesktopServices()
        {
            string destination = Environment.GetEnvironmentVariable("TIANQI_DESKTOP_HOME");
            if (String.IsNullOrWhiteSpace(destination))
            {
                string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if (String.IsNullOrEmpty(local)) throw new LaunchError("找不到本机的应用数据文件夹。");
                destination = Path.Combine(local, "TianqiWriter");
            }
            if (destination.Length < 4 || !Char.IsLetter(destination[0]) || destination[1] != ':' ||
                (destination[2] != '\\' && destination[2] != '/'))
                throw new LaunchError("请给新版指定一个独立的本机数据文件夹。");
            Home = Path.GetFullPath(destination).TrimEnd('\\');
            if (TestInstance && Home.IndexOf(@"\.dev-data\windows-test\", StringComparison.OrdinalIgnoreCase) < 0)
                throw new LaunchError("隔离测试必须使用独立的临时书库。");
            for (var item = new DirectoryInfo(Home); item != null; item = item.Parent)
            {
                if (item.Name.TrimEnd(' ', '.').Equals("OpenWrite", StringComparison.OrdinalIgnoreCase) ||
                    (item.Exists && (item.Attributes & FileAttributes.ReparsePoint) != 0))
                    throw new LaunchError("新版需要独立的数据文件夹。请勿选择旧版文件夹或目录链接。");
            }
            if (Home.Length < 4) throw new LaunchError("请选择独立的数据文件夹。");
        }

        private static void CheckFiles()
        {
            string[] files = { "tianqi-api.exe", "tianqi-runtime.exe", @"ui\index.html",
                @"node_modules\@libsql\win32-x64-msvc\index.node",
                @"node_modules\@libsql\win32-x64-msvc\package.json" };
            foreach (string name in files)
            {
                string path = Path.Combine(BaseDir, name);
                if (!File.Exists(path) || new FileInfo(path).Length == 0)
                    throw new LaunchError("缺少 " + name + "。请将整个压缩包解压到同一个文件夹，再打开天启写作助手。");
            }
            string html = File.ReadAllText(Path.Combine(BaseDir, @"ui\index.html"));
            if (html.IndexOf("<html", StringComparison.OrdinalIgnoreCase) < 0 ||
                html.IndexOf("<script", StringComparison.OrdinalIgnoreCase) < 0)
                throw new LaunchError("书架页面不完整。请重新解压应用。");
        }

        private static void CheckPort(int port)
        {
            var listener = new TcpListener(IPAddress.Loopback, port);
            try
            {
                listener.ExclusiveAddressUse = true;
                listener.Start();
            }
            catch (SocketException)
            {
                throw new LaunchError("本机端口 " + port + " 不可用。请关闭占用它的程序后重新打开。");
            }
            finally { listener.Stop(); }
        }

        private Process Launch(string file)
        {
            var start = new ProcessStartInfo(Path.Combine(BaseDir, file)) {
                WorkingDirectory = BaseDir, UseShellExecute = false, CreateNoWindow = true
            };
            start.EnvironmentVariables["TIANQI_HOME"] = Home;
            start.EnvironmentVariables["TIANQI_LOCAL_HOME"] = Home;
            start.EnvironmentVariables["OPENWRITE_API_PORT"] = ApiPort.ToString();
            start.EnvironmentVariables["OPENWRITE_LOCAL_RUNTIME_PORT"] = RuntimePort.ToString();
            if (file == "tianqi-api.exe")
                start.EnvironmentVariables["OPENWRITE_UI_DIR"] = Path.Combine(BaseDir, "ui");
            var process = Process.Start(start);
            if (process == null) throw new LaunchError("未能启动 " + file + "。");
            try { job.Add(process); }
            catch
            {
                try { if (!process.HasExited) process.Kill(); }
                finally { process.Dispose(); }
                throw;
            }
            return process;
        }

        [DataContract]
        private sealed class Health
        {
            [DataMember(Name = "status")] public string Status { get; set; }
        }

        private static async Task<bool> Healthy(HttpClient http, int port, CancellationToken token)
        {
            try
            {
                using (var res = await http.GetAsync("http://127.0.0.1:" + port + "/health", token))
                {
                    if (res.StatusCode != HttpStatusCode.OK) return false;
                    using (var stream = await res.Content.ReadAsStreamAsync())
                    {
                        var health = new DataContractJsonSerializer(typeof(Health)).ReadObject(stream) as Health;
                        return health != null && health.Status == "ok";
                    }
                }
            }
            catch (HttpRequestException) { return false; }
            catch (SerializationException) { return false; }
            catch (TaskCanceledException) { token.ThrowIfCancellationRequested(); return false; }
        }

        internal bool Alive
        {
            get { return api != null && runtime != null && !api.HasExited && !runtime.HasExited; }
        }

        internal bool Ready()
        {
            if (!Alive) throw new LaunchError("本地服务已停止。请关闭窗口后重新打开天启写作助手。");
            return Listeners.OwnsBoth(api.Id, runtime.Id);
        }

        internal async Task Start(CancellationToken token)
        {
            CheckFiles();
            CheckPort(ApiPort);
            CheckPort(RuntimePort);
            Directory.CreateDirectory(Home);
            job = new ServiceJob();
            runtime = Launch("tianqi-runtime.exe");
            api = Launch("tianqi-api.exe");
            using (var http = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false }))
            {
                http.Timeout = TimeSpan.FromMilliseconds(1600);
                http.MaxResponseContentBufferSize = 65536;
                var elapsed = Stopwatch.StartNew();
                while (elapsed.Elapsed < TimeSpan.FromSeconds(45))
                {
                    token.ThrowIfCancellationRequested();
                    if (Ready() && await Healthy(http, RuntimePort, token) &&
                        Ready() && await Healthy(http, ApiPort, token) && Ready()) return;
                    await Task.Delay(180, token);
                }
            }
            throw new LaunchError("本地服务启动超时。请关闭窗口后重新打开天启写作助手。");
        }

        public void Dispose()
        {
            if (job != null) job.Dispose();
            job = null;
            foreach (var child in new[] { api, runtime })
            {
                if (child == null) continue;
                try { child.WaitForExit(1500); }
                catch (InvalidOperationException) { }
                finally { child.Dispose(); }
            }
            api = runtime = null;
        }
    }
}
