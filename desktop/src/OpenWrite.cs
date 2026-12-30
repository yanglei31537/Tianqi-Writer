using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

[assembly: AssemblyTitle("天启写作助手")]
[assembly: AssemblyProduct("天启写作助手")]
[assembly: AssemblyDescription("天启写作助手 Windows 桌面版")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]
[assembly: AssemblyInformationalVersion("1.0.0")]

namespace OpenWriteStudio
{
    internal static class Program
    {
        internal const string Name = "天启写作助手";
        private static readonly string AppId = "Tianqi.WritingAssistant.Source" + (DesktopServices.TestInstance ? ".qa" : "");
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SetCurrentProcessExplicitAppUserModelID(string id);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern uint RegisterWindowMessage(string message);
        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
        internal static readonly uint BringForward = RegisterWindowMessage(AppId + ".Activate");

        [STAThread]
        private static void Main()
        {
            bool first;
            using (var mutex = new Mutex(true, @"Local\" + AppId, out first))
            {
                if (!first)
                {
                    PostMessage(new IntPtr(0xffff), BringForward, IntPtr.Zero, IntPtr.Zero);
                    return;
                }
                SetCurrentProcessExplicitAppUserModelID("Tianqi.WritingAssistant.Desktop" + (DesktopServices.TestInstance ? ".qa" : ""));
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                try
                {
                    foreach (var file in new[] { "Microsoft.Web.WebView2.Core.dll", "WebView2Loader.dll" })
                        if (!File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, file)))
                            throw new LaunchError("缺少 " + file + "。请完整解压应用。");
                    Run();
                }
                catch (Exception ex)
                {
                    MessageBox.Show(ex is LaunchError ? ex.Message : "未能打开窗口。请检查应用是否完整解压。",
                        Program.Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                finally { mutex.ReleaseMutex(); }
            }
        }

        private static void Run()
        {
            // Keep the full size family for the window and taskbar. The shell
            // cache can otherwise return a single low-resolution image.
            using (var data = typeof(Program).Assembly.GetManifestResourceStream("Tianqi.Brand.ico"))
            using (var icon = new Icon(data, SystemInformation.IconSize))
            using (var window = new MainWindow(icon)) Application.Run(window);
        }
    }

    internal sealed class MainWindow : Form
    {
        private readonly CancellationTokenSource closing = new CancellationTokenSource();
        private readonly System.Windows.Forms.Timer monitor = new System.Windows.Forms.Timer { Interval = 1200 };
        private DesktopServices services;
        private CoreWebView2Controller controller;
        private bool displayed, failed;
        private bool closePending, closeApproved;
        private CancellationTokenSource flushAttempt;
        private string message = "正在准备书架…";

        internal MainWindow(Icon appIcon)
        {
            Text = Program.Name;
            Icon = appIcon;
            BackColor = Color.FromArgb(250, 250, 251);
            DoubleBuffered = true;
            StartPosition = FormStartPosition.CenterScreen;
            var area = Screen.FromPoint(Cursor.Position).WorkingArea;
            MinimumSize = new Size(Math.Min(area.Width, 960), Math.Min(area.Height, 640));
            Size = new Size((int)(area.Width * 0.90), (int)(area.Height * 0.91));
            monitor.Tick += delegate
            {
                try { if (!services.Ready()) Fail("本地连接中断。请重新打开应用。"); }
                catch (Exception ex) { Fail(ErrorText(ex)); }
            };
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            if (displayed) return;
            int y = ClientSize.Height / 2;
            int w = Math.Min(700, Math.Max(100, ClientSize.Width - 64));
            var center = TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter |
                TextFormatFlags.NoPrefix | TextFormatFlags.WordBreak;
            using (var title = new Font("Microsoft YaHei UI", 20f, FontStyle.Bold))
            using (var detail = new Font("Microsoft YaHei UI", 11f))
            {
                TextRenderer.DrawText(e.Graphics, failed ? Program.Name + " 暂时无法使用" : Program.Name,
                    title, new Rectangle(0, y - 90, ClientSize.Width, 82), Color.FromArgb(35, 36, 39), center);
                TextRenderer.DrawText(e.Graphics, message, detail,
                    new Rectangle((ClientSize.Width - w) / 2, y, w, 116), Color.FromArgb(84, 87, 94),
                    TextFormatFlags.HorizontalCenter | TextFormatFlags.NoPrefix | TextFormatFlags.WordBreak);
            }
        }

        private static string ErrorText(Exception ex)
        {
            if (ex is LaunchError) return ex.Message;
            if (ex is UnauthorizedAccessException) return "没有写入权限。请检查本机数据文件夹。";
            if (ex is WebView2RuntimeNotFoundException)
                return "本机没有可用的 Microsoft Edge WebView2 运行环境。请先检查系统组件。";
            return "请检查应用是否完整解压，并确认本机 WebView2 可用。错误代码 0x" + ex.HResult.ToString("X8");
        }

        protected override async void OnShown(EventArgs e)
        {
            base.OnShown(e);
            var token = closing.Token;
            try
            {
                CoreWebView2Environment.GetAvailableBrowserVersionString(null);
                services = new DesktopServices();
                await services.Start(token);
                token.ThrowIfCancellationRequested();
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(services.Home, "WebView2"), null);
                token.ThrowIfCancellationRequested();
                var browser = await env.CreateCoreWebView2ControllerAsync(Handle);
                if (token.IsCancellationRequested) { browser.Close(); return; }
                controller = browser;
                controller.IsVisible = false;
                controller.Bounds = ClientRectangle;
                var page = controller.CoreWebView2;
                page.Settings.IsStatusBarEnabled = false;
                page.Settings.AreHostObjectsAllowed = false;
                page.Settings.IsWebMessageEnabled = false;
                page.Settings.IsPasswordAutosaveEnabled = false;
                page.Settings.IsGeneralAutofillEnabled = false;
                page.Settings.IsBuiltInErrorPageEnabled = false;
                page.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs args)
                {
                    if (closePending || !args.Uri.StartsWith(DesktopServices.Origin + "/", StringComparison.OrdinalIgnoreCase)
                        || !services.Alive) args.Cancel = true;
                };
                page.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs args)
                {
                    args.Handled = true;
                    if (args.Uri.StartsWith(DesktopServices.Origin + "/", StringComparison.OrdinalIgnoreCase))
                        page.Navigate(args.Uri);
                };
                page.AddWebResourceRequestedFilter(DesktopServices.Origin + "/*",
                    CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
                page.WebResourceRequested += delegate(object sender, CoreWebView2WebResourceRequestedEventArgs args)
                {
                    if (!services.Alive)
                        args.Response = env.CreateWebResourceResponse(Stream.Null, 503, "Unavailable", "");
                };
                page.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs args)
                {
                    if (token.IsCancellationRequested || displayed || failed) return;
                    if (!args.IsSuccess || args.HttpStatusCode < 200 || args.HttpStatusCode >= 400)
                    {
                        BeginInvoke(new Action(() => Fail("未能读取书架页面。请检查应用旁的 ui 文件夹。")));
                        return;
                    }
                    displayed = true;
                    AdjustBrowser();
                    if (ContainsFocus) controller.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
                };
                page.ProcessFailed += delegate(object sender, CoreWebView2ProcessFailedEventArgs args)
                {
                    if ((args.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                        args.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) &&
                        !token.IsCancellationRequested)
                        BeginInvoke(new Action(() => Fail("显示页面的进程已关闭。请重新打开应用。")));
                };
                if (!services.Ready()) throw new LaunchError("本地服务未能正常启动。请重新打开应用。");
                monitor.Start();
                page.Navigate(DesktopServices.Origin + "/dashboard/projects");
            }
            catch (Exception ex) { if (!token.IsCancellationRequested) Fail(ErrorText(ex)); }
        }

        private void Fail(string reason)
        {
            if (failed || closing.IsCancellationRequested) return;
            failed = true;
            message = reason;
            Text = Program.Name + " · 暂时无法使用";
            Stop();
            Invalidate();
        }

        private void Stop()
        {
            monitor.Stop();
            displayed = false;
            if (flushAttempt != null) flushAttempt.Cancel();
            if (controller != null)
            {
                try { controller.Close(); } catch (COMException) { }
                catch (InvalidOperationException) { } // The renderer has already exited.
                controller = null;
            }
            if (services != null) services.Dispose();
        }

        private void AdjustBrowser()
        {
            if (controller == null || !displayed) return;
            controller.IsVisible = WindowState != FormWindowState.Minimized;
            if (controller.IsVisible) controller.Bounds = ClientRectangle;
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Program.BringForward && Program.BringForward != 0)
            {
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                Activate();
                return;
            }
            base.WndProc(ref m);
        }

        protected override void OnResize(EventArgs e) { base.OnResize(e); AdjustBrowser(); }
        protected override void OnMove(EventArgs e)
        {
            base.OnMove(e);
            if (displayed) controller.NotifyParentWindowPositionChanged();
        }

        // ExecuteScriptAsync serializes the immediate return value, not a JS
        // Promise. Each invocation owns its result object, so a late response
        // from a timed-out save cannot approve a subsequent close request.
        private static async Task<bool> FlushEditor(CoreWebView2 page, CancellationToken token)
        {
            string id = Guid.NewGuid().ToString("N");
            const string start = @"(() => {
                if (typeof window.__openWriteFlush !== 'function') return 1;
                const state = { id: 'ATTEMPT', result: 0 };
                window.__openWriteCloseState = state;
                try {
                    Promise.resolve(window.__openWriteFlush()).then(
                        saved => { state.result = saved === true ? 1 : -1; },
                        () => { state.result = -1; }
                    );
                } catch (_) { state.result = -1; }
                return state.result;
            })()";
            const string poll = @"(() => {
                const state = window.__openWriteCloseState;
                return state && state.id === 'ATTEMPT' ? state.result : -1;
            })()";
            try
            {
                string result = await page.ExecuteScriptAsync(start.Replace("ATTEMPT", id));
                string query = poll.Replace("ATTEMPT", id);
                while (result == "0")
                {
                    await Task.Delay(75, token);
                    token.ThrowIfCancellationRequested();
                    result = await page.ExecuteScriptAsync(query);
                }
                return !token.IsCancellationRequested && result == "1";
            }
            catch (Exception) { return false; }
        }

        private async void CloseAfterSaving()
        {
            if (IsDisposed || Disposing) return;
            bool saved = false;
            bool timedOut = false;
            using (var attempt = CancellationTokenSource.CreateLinkedTokenSource(closing.Token))
            {
                flushAttempt = attempt;
                try
                {
                    if (displayed && controller != null)
                    {
                        Text = Program.Name + " · 正在保存…";
                        Enabled = false; // Block edits between the snapshot and process shutdown.
                        var deadline = Task.Delay(TimeSpan.FromSeconds(10), attempt.Token);
                        var flush = FlushEditor(controller.CoreWebView2, attempt.Token);
                        // Bound the entire exchange, including a stuck first ExecuteScriptAsync.
                        if (await Task.WhenAny(flush, deadline) == flush) saved = await flush;
                        else timedOut = !attempt.IsCancellationRequested;
                    }
                }
                catch (Exception) { saved = false; }
                finally
                {
                    flushAttempt = null;
                    attempt.Cancel();
                    if (!IsDisposed && !Disposing)
                    {
                        Enabled = true;
                        if (!failed) Text = Program.Name;
                    }
                }
            }
            if (IsDisposed || Disposing || closing.IsCancellationRequested) return;
            if (!saved || failed)
            {
                string reason = failed ? "写作页面已停止，无法确认更改是否保存。"
                    : timedOut ? "保存时间过长，暂时无法确认是否保存成功。" : "无法确认最近的更改已保存。";
                string stay = failed ? "保留窗口，查看错误提示。" : "返回继续写作并重试保存。";
                var choice = MessageBox.Show(this,
                    reason + "\r\n\r\n要放弃未保存的更改并退出吗？\r\n选择“否”可" + stay,
                    Program.Name + " · 保存未确认", MessageBoxButtons.YesNo, MessageBoxIcon.Warning,
                    MessageBoxDefaultButton.Button2);
                if (choice != DialogResult.Yes)
                {
                    closePending = false;
                    Activate();
                    return;
                }
            }
            closeApproved = true;
            Close();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            base.OnFormClosing(e);
            if (e.Cancel) return;
            if (!closeApproved && (closePending || (displayed && controller != null)))
            {
                e.Cancel = true;
                if (!closePending)
                {
                    closePending = true;
                    // Let the original WM_CLOSE return before starting a new close cycle.
                    BeginInvoke(new Action(CloseAfterSaving));
                }
                return;
            }
            closing.Cancel();
            Stop();
        }
        protected override void Dispose(bool disposing)
        {
            if (disposing && !IsDisposed)
            {
                closing.Cancel();
                Stop();
                monitor.Dispose();
                closing.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
