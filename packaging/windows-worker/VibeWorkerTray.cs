// VibeWorkerTray.exe: Vibe Worker's icon next to the clock, and what Node can't do for it on Windows. It lies beside vibe-worker.exe.
//
// Compiled with the C# compiler that comes with the .NET Framework (scripts/build-worker-installer.mjs), so it must stay C# 5:
// no string interpolation, no ?. operator. scripts/worker-tray-check.mjs tries it on a real Windows.
//
//   VibeWorkerTray.exe            the icon, one for each session: says how the worker is, and tells it how the session is used. A
//                                 second one ends at once. That of the person at setup also starts the worker where it runs as a
//                                 tray app, and takes it along when it goes; has setup's script switch between background and
//                                 tray; and tries the graphics cards in its session when one of them fails in the background.
//   VibeWorkerTray.exe --open     the same, and opens the worker's page in the browser once that answers. Where an icon runs already, that one hears of it, too:
//                                 it starts a worker again that it has given up
//   VibeWorkerTray.exe --autostart on|off
//                                 whether the icon starts when this person signs in (setup, for a tray app)
//   VibeWorkerTray.exe --leave    the worker leaves its server for good (the uninstaller). Exit code 0: the server has heard it,
//                                 1: it hasn't within 3 s
//   VibeWorkerTray.exe --ticket <pipe>
//                                 started by the icon with Windows' permission, only to make a ticket for the page
//   VibeWorkerTray.exe --watch    started by the worker, under its account, with nothing to see: keeps this PC awake, hears of
//                                 sleep and shutdown, and says what the worker can't ask Windows itself. Ends with its input.
//   VibeWorkerTray.exe --quit     tells every program of this name in this folder, in all sessions, to end. Exit code 0 when they
//                                 and vibe-worker.exe of this folder are gone, 1 when they aren't after 10 s.
//
// The worker and --watch talk by lines, over input and output:
//   in    awake 1|0 · films <pid>,<pid> · done sleep · done shutdown
//   out   {"type":"hello","session":0,"sleepNotice":true,"sleepAfterS":1800,"person":true}
//                                 sleepAfterS: on mains power, 0 = never, null = not known. person: setup knows who set this PC up
//         {"type":"state","battery":false,"awake":true,"cpu":[[<pid>,<ms>]],"sessions":[[<id>,true|false|null]],"ends":false}
//                                 every 2 s. cpu: the processor time of each film's program. sessions: those that somebody uses,
//                                 and whether they are locked (null = not known). ends: Windows is ending the session of this program
//         {"type":"sleep"} {"type":"wake"} {"type":"shutdown"} {"type":"quit"} {"type":"error","what":"awake"|"quit","code":<n>}
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Vibe Worker")]
[assembly: AssemblyProduct("Vibe Worker")]
[assembly: AssemblyDescription("Vibe Worker's part for Windows")]

namespace Vibe.WorkerTray
{
    static class Program
    {
        const int LeaveMs = 3000;

        // For as long as this program runs.
        static Mutex running;
        static EventWaitHandle quit, opened;

        [STAThread]
        static int Main(string[] args)
        {
            switch (String.Join(" ", args))
            {
                case "": return RunIcon(false);
                case "--open": return RunIcon(true);
                case "--watch": return Watch.Run();
                case "--quit": return Quit.Run();
                case "--autostart on": return Autostart.Set(true);
                case "--autostart off": return Autostart.Set(false);
                case "--leave": return WorkerPage.Leave(LeaveMs) ? 0 : 1;
            }
            return args.Length == 2 && args[0] == "--ticket" ? Permission.Give(args[1]) : 2;
        }

        static int RunIcon(bool open)
        {
            bool first;
            try { running = new Mutex(true, @"Local\VibeWorkerTray.Running", out first); }
            catch (UnauthorizedAccessException) { first = false; } // that of another account, in this same session
            if (!first && !open) return 0;

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            TrayIcon icon = first ? new TrayIcon() : null;
            quit = QuitSignal.Make();
            if (quit != null) ThreadPool.RegisterWaitForSingleObject(quit, delegate { if (icon != null) icon.Quit(); else Line.End(); }, null, Timeout.Infinite, true);

            if (icon == null)
            {
                OpenSignal.Give();
                new OpenWindow(null).Disposed += delegate { Application.ExitThread(); };
            }
            else
            {
                opened = OpenSignal.Make();
                if (opened != null) ThreadPool.RegisterWaitForSingleObject(opened, delegate { icon.TryAgain(); }, null, Timeout.Infinite, false);
                if (open) icon.Open();
            }
            Application.Run();
            return 0;
        }
    }

    static class Native
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        internal struct ReasonContext { public uint Version; public uint Flags; [MarshalAs(UnmanagedType.LPWStr)] public string Reason; }
        [DllImport("kernel32.dll", SetLastError = true)] internal static extern IntPtr PowerCreateRequest(ref ReasonContext context);
        [DllImport("kernel32.dll", SetLastError = true)] internal static extern bool PowerSetRequest(IntPtr request, int type);
        [DllImport("kernel32.dll", SetLastError = true)] internal static extern bool PowerClearRequest(IntPtr request, int type);

        internal delegate uint PowerCallback(IntPtr context, uint type, IntPtr setting);
        [StructLayout(LayoutKind.Sequential)]
        internal struct PowerSubscriber { public PowerCallback Callback; public IntPtr Context; }
        [DllImport("powrprof.dll")]
        internal static extern uint PowerRegisterSuspendResumeNotification(uint flags, ref PowerSubscriber subscriber, out IntPtr handle);

        [DllImport("powrprof.dll")] internal static extern uint PowerGetActiveScheme(IntPtr root, out IntPtr scheme);
        [DllImport("powrprof.dll")]
        internal static extern uint PowerReadACValueIndex(IntPtr root, IntPtr scheme, ref Guid group, ref Guid setting, out uint value);
        [DllImport("kernel32.dll")] internal static extern IntPtr LocalFree(IntPtr memory);

        [DllImport("kernel32.dll")] internal static extern bool SetProcessShutdownParameters(uint level, uint flags);
        [DllImport("user32.dll")] internal static extern int GetSystemMetrics(int what);

        [StructLayout(LayoutKind.Sequential)]
        internal struct SessionInfo { public int Id; public IntPtr Station; public int State; }
        [DllImport("wtsapi32.dll", EntryPoint = "WTSEnumerateSessionsW", SetLastError = true)]
        internal static extern bool WTSEnumerateSessions(IntPtr server, int reserved, int version, out IntPtr list, out int count);
        [DllImport("wtsapi32.dll", EntryPoint = "WTSQuerySessionInformationW", SetLastError = true)]
        internal static extern bool WTSQuerySessionInformation(IntPtr server, int session, int what, out IntPtr answer, out int bytes);
        [DllImport("wtsapi32.dll")] internal static extern void WTSFreeMemory(IntPtr memory);
        [DllImport("kernel32.dll")] internal static extern int WTSGetActiveConsoleSessionId();

        [StructLayout(LayoutKind.Sequential)] internal struct LastInput { public uint Size; public uint Tick; }
        [DllImport("user32.dll")] internal static extern bool GetLastInputInfo(ref LastInput info);
        [DllImport("kernel32.dll")] internal static extern ulong GetTickCount64();
        [DllImport("shell32.dll")] internal static extern int SHQueryUserNotificationState(out int state);
        [DllImport("user32.dll")] internal static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] internal static extern IntPtr GetShellWindow();
        [DllImport("user32.dll")] internal static extern IntPtr GetDesktopWindow();
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] internal static extern int GetClassName(IntPtr window, StringBuilder name, int length);
        [StructLayout(LayoutKind.Sequential)] internal struct Rect { public int Left, Top, Right, Bottom; }
        [DllImport("user32.dll")] internal static extern bool GetWindowRect(IntPtr window, out Rect rect);
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        internal static extern uint ExtractIconEx(string file, int index, IntPtr[] large, IntPtr[] small, uint count);

        [DllImport("kernel32.dll", SetLastError = true)] internal static extern IntPtr OpenProcess(uint access, bool inherit, int id);
        [DllImport("kernel32.dll")] internal static extern bool TerminateProcess(IntPtr process, uint exitCode); // -1: this one
        [DllImport("kernel32.dll")] internal static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        internal static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder name, ref int length);
    }

    /// <summary>The words of --watch, a line each way.</summary>
    static class Line
    {
        static readonly TextReader input = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII);
        static readonly TextWriter output = new StreamWriter(Console.OpenStandardOutput(), Encoding.ASCII);

        internal static string Read() { return input.ReadLine(); }

        internal static void Say(string json)
        {
            try
            {
                lock (output) { output.Write(json + "\n"); output.Flush(); }
            }
            catch (IOException) { End(); } // nobody listens any more: the worker is gone
        }

        /// <summary>
        /// Ends this program at once, whatever else it is doing: it may not hang on its way out, or it would keep the PC awake for good.
        /// Windows takes back all that this program had. (A precaution: Environment.Exit does more on its way, and was seen to hang in Wine,
        /// with its Mono; with .NET on Windows that hasn't been seen.)
        /// </summary>
        internal static void End() { Native.TerminateProcess(new IntPtr(-1), 0); }

        internal static void SayError(string what, int code)
        {
            Say("{\"type\":\"error\",\"what\":\"" + what + "\",\"code\":" + Number(code) + "}");
        }

        internal static string Number(long n) { return n.ToString(CultureInfo.InvariantCulture); }
        internal static string Word(bool b) { return b ? "true" : "false"; }
    }

    /// <summary>--watch: the copy without an icon.</summary>
    static class Watch
    {
        const int StateEveryMs = 2000;

        // What Windows calls or looks at for as long as this runs stays in static fields: else .NET takes it away.
        static readonly Native.PowerCallback powerCallback = OnPower;
        static EventWaitHandle quit;
        static HiddenWindow window;
        static System.Threading.Timer timer;

        static readonly Announcement sleep = new Announcement("sleep");
        static readonly Announcement shutdown = new Announcement("shutdown");
        static readonly AwakeRequest awake = new AwakeRequest();
        static volatile int[] films = new int[0];

        internal static int Run()
        {
            // In the background nobody can stop a shutdown any more when this hears of it, and it is told before the worker is, which is ended without a word.
            SessionEnd.BeTold(Process.GetCurrentProcess().SessionId == 0 ? SessionEnd.First : SessionEnd.AfterPrograms);
            window = new HiddenWindow(shutdown.SayAndWait, delegate { });

            Native.PowerSubscriber subscriber = new Native.PowerSubscriber();
            subscriber.Callback = powerCallback;
            IntPtr registered;
            // 2: by a callback, which needs no window and so works with nobody signed in.
            bool sleepNotice = Native.PowerRegisterSuspendResumeNotification(2, ref subscriber, out registered) == 0;

            Line.Say("{\"type\":\"hello\",\"session\":" + Line.Number(Process.GetCurrentProcess().SessionId) +
                ",\"sleepNotice\":" + Line.Word(sleepNotice) + ",\"sleepAfterS\":" + SleepAfter() + ",\"person\":" + Line.Word(Chosen.HasPerson) + "}");

            quit = QuitSignal.Make();
            if (quit != null) ThreadPool.RegisterWaitForSingleObject(quit, delegate { Line.Say("{\"type\":\"quit\"}"); }, null, Timeout.Infinite, true);
            else Line.SayError("quit", 183); // ERROR_ALREADY_EXISTS

            Thread reader = new Thread(Listen);
            reader.IsBackground = true;
            reader.Start();

            // Begun anew after each state, so that they don't pile up when one takes long.
            timer = new System.Threading.Timer(delegate { SayState(); timer.Change(StateEveryMs, Timeout.Infinite); });
            timer.Change(0, Timeout.Infinite);

            Application.Run(); // for the window
            return 0;
        }

        static uint OnPower(IntPtr context, uint type, IntPtr setting)
        {
            if (type == 4) sleep.SayAndWait();                       // PBT_APMSUSPEND
            else if (type == 18) Line.Say("{\"type\":\"wake\"}");    // PBT_APMRESUMEAUTOMATIC: comes after each sleep, 7 only when somebody woke the PC
            return 0;
        }

        static void Listen()
        {
            string line;
            while ((line = Line.Read()) != null)
            {
                if (line == "awake 1") awake.Set(true);
                else if (line == "awake 0") awake.Set(false);
                else if (line == "done sleep") sleep.Answered();
                else if (line == "done shutdown") shutdown.Answered();
                else if (line.StartsWith("films", StringComparison.Ordinal)) films = Numbers(line.Substring(5));
            }
            Line.End(); // the worker is gone
        }

        static int[] Numbers(string list)
        {
            List<int> numbers = new List<int>();
            foreach (string s in list.Split(','))
            {
                int n;
                if (Int32.TryParse(s, NumberStyles.AllowLeadingWhite, CultureInfo.InvariantCulture, out n)) numbers.Add(n);
            }
            return numbers.ToArray();
        }

        static void SayState()
        {
            // Offline only: "unknown" is what a PC without a battery can say.
            bool battery = SystemInformation.PowerStatus.PowerLineStatus == PowerLineStatus.Offline;
            Line.Say("{\"type\":\"state\",\"battery\":" + Line.Word(battery) + ",\"awake\":" + Line.Word(awake.On) +
                ",\"cpu\":[" + String.Join(",", FilmTimes()) + "],\"sessions\":[" + String.Join(",", Sessions.InUse()) + "],\"ends\":" + Line.Word(SessionEnd.GoesOn) + "}");
        }

        /// <summary>[pid, ms] for each program that makes a film. One that has ended is left out.</summary>
        static List<string> FilmTimes()
        {
            List<string> times = new List<string>();
            foreach (int pid in films)
            {
                try
                {
                    using (Process p = Process.GetProcessById(pid))
                        times.Add("[" + Line.Number(pid) + "," + Line.Number((long)p.TotalProcessorTime.TotalMilliseconds) + "]");
                }
                catch (ArgumentException) { }
                catch (InvalidOperationException) { }
                catch (Win32Exception) { }
            }
            return times;
        }

        /// <summary>After how many seconds without use Windows puts this PC to sleep on mains power, by the power plan in use.</summary>
        static string SleepAfter()
        {
            IntPtr scheme;
            if (Native.PowerGetActiveScheme(IntPtr.Zero, out scheme) != 0) return "null";
            Guid sleepGroup = new Guid("238C9FA8-0AAD-41ED-83F4-97BE242C8F20"), sleepAfter = new Guid("29F6C1DB-86DA-48C5-9FDB-F2B67B1F44DA");
            uint seconds;
            uint failed = Native.PowerReadACValueIndex(IntPtr.Zero, scheme, ref sleepGroup, ref sleepAfter, out seconds);
            Native.LocalFree(scheme);
            return failed == 0 ? Line.Number(seconds) : "null";
        }
    }

    /// <summary>Tells the worker that this PC goes to sleep or shuts down, and waits until its goodbye to the server is out. Windows allows about 2 s.</summary>
    sealed class Announcement
    {
        const int AnswerMs = 1500;
        readonly string what;
        readonly ManualResetEvent answered = new ManualResetEvent(false);

        internal Announcement(string what) { this.what = what; }

        internal void SayAndWait()
        {
            answered.Reset();
            Line.Say("{\"type\":\"" + what + "\"}");
            answered.WaitOne(AnswerMs);
        }

        internal void Answered() { answered.Set(); }
    }

    /// <summary>Keeps this PC awake, with a reason that `powercfg /requests` shows. Windows takes it back when this program ends.</summary>
    sealed class AwakeRequest
    {
        const int SystemRequired = 1; // the screen may go off
        IntPtr request;
        volatile bool on;

        internal bool On { get { return on; } }

        internal void Set(bool wanted)
        {
            if (wanted == on) return;
            if (request == IntPtr.Zero)
            {
                Native.ReasonContext context = new Native.ReasonContext();
                context.Flags = 1; // the reason is a text
                context.Reason = "Vibe Worker is converting a film";
                IntPtr made = Native.PowerCreateRequest(ref context);
                if (made == new IntPtr(-1)) { Line.SayError("awake", Marshal.GetLastWin32Error()); return; }
                request = made;
            }
            bool done = wanted ? Native.PowerSetRequest(request, SystemRequired) : Native.PowerClearRequest(request, SystemRequired);
            if (done) on = wanted;
            else Line.SayError("awake", Marshal.GetLastWin32Error());
        }
    }

    /// <summary>
    /// Windows tells one program after the other that a session ends, those with the highest level first, and somebody can still stop it then: a program with something that
    /// isn't saved holds it up. Whoever has been told by then goes on. So what runs in a person's session is told after other programs, which have 0x280.
    /// </summary>
    static class SessionEnd
    {
        internal const uint First = 0x3FF, AfterPrograms = 0x27F, Last = 0x270;

        internal static void BeTold(uint level) { Native.SetProcessShutdownParameters(level, 0); }

        /// <summary>Windows is at it now.</summary>
        internal static bool GoesOn { get { return Native.GetSystemMetrics(0x2000) != 0; } } // SM_SHUTTINGDOWN
    }

    /// <summary>Never shown: Windows tells programs of a shutdown by their windows.</summary>
    sealed class HiddenWindow : NativeWindow
    {
        readonly Action onShutdown, onSignOut;

        internal HiddenWindow(Action onShutdown, Action onSignOut)
        {
            this.onShutdown = onShutdown;
            this.onSignOut = onSignOut;
            CreateParams p = new CreateParams();
            p.Caption = "Vibe Worker";
            CreateHandle(p);
        }

        protected override void WndProc(ref Message m)
        {
            // WM_ENDSESSION, when it really ends (wParam). ENDSESSION_LOGOFF: somebody only signs out.
            if (m.Msg == 0x0016 && m.WParam != IntPtr.Zero)
            {
                if ((m.LParam.ToInt64() & 0x80000000L) == 0) onShutdown();
                else onSignOut();
            }
            base.WndProc(ref m);
        }
    }

    static class Sessions
    {
        /// <summary>[id, locked] for each session that somebody uses, at this PC or from another one.</summary>
        internal static List<string> InUse()
        {
            List<string> sessions = new List<string>();
            IntPtr list;
            int count;
            if (!Native.WTSEnumerateSessions(IntPtr.Zero, 0, 1, out list, out count))
            {
                // Windows doesn't list them for this account: then the one at the screen, of which more isn't known.
                int console = Native.WTSGetActiveConsoleSessionId();
                if (console != -1) sessions.Add("[" + Line.Number(console) + ",null]");
                return sessions;
            }
            try
            {
                int size = Marshal.SizeOf(typeof(Native.SessionInfo));
                for (int i = 0; i < count; i++)
                {
                    Native.SessionInfo s = (Native.SessionInfo)Marshal.PtrToStructure(new IntPtr(list.ToInt64() + i * size), typeof(Native.SessionInfo));
                    if (s.State != 0) continue; // WTSActive
                    bool? locked = IsLocked(s.Id);
                    sessions.Add("[" + Line.Number(s.Id) + "," + (locked == null ? "null" : Line.Word(locked == true)) + "]");
                }
            }
            finally { Native.WTSFreeMemory(list); }
            return sessions;
        }

        /// <summary>Somebody uses it, at this PC or from another one.</summary>
        internal static bool IsActive(int id)
        {
            IntPtr answer;
            int bytes;
            if (!Native.WTSQuerySessionInformation(IntPtr.Zero, id, 8, out answer, out bytes)) return false; // WTSConnectState
            try { return Marshal.ReadInt32(answer) == 0; } // WTSActive
            finally { Native.WTSFreeMemory(answer); }
        }

        /// <summary>null: Windows doesn't say it.</summary>
        internal static bool? IsLocked(int id)
        {
            IntPtr answer;
            int bytes;
            if (!Native.WTSQuerySessionInformation(IntPtr.Zero, id, 25, out answer, out bytes)) return null; // WTSSessionInfoEx
            try
            {
                // WTSINFOEXW: the level (1), and from byte 8 on id, state and flags. Flags: 0 locked, 1 not locked, else unknown.
                if (bytes < 20 || Marshal.ReadInt32(answer) != 1) return null;
                int flags = Marshal.ReadInt32(answer, 16);
                return flags == 0 ? true : flags == 1 ? false : (bool?)null;
            }
            finally { Native.WTSFreeMemory(answer); }
        }
    }

    /// <summary>What --quit sets: one event for each process, by its number. And by what one --quit knows another.</summary>
    static class QuitSignal
    {
        static string NameFor(int pid) { return @"Global\VibeWorkerTray.Quit." + Line.Number(pid); }
        /// <summary>The mark of a --quit: it is there for as long as that one runs, and nobody sets it.</summary>
        static string MarkOf(int pid) { return @"Global\VibeWorkerTray.Quits." + Line.Number(pid); }

        /// <summary>null when it can't be had.</summary>
        internal static EventWaitHandle Make() { return Signal.Make(NameFor(Process.GetCurrentProcess().Id), EventResetMode.ManualReset); }

        /// <summary>Marks this program as a --quit. (Without its mark others take it for an icon, and wait for it too.)</summary>
        internal static EventWaitHandle Mark() { return Signal.Make(MarkOf(Process.GetCurrentProcess().Id), EventResetMode.ManualReset); }

        /// <summary>
        /// Whether that is a --quit, as far as this account may know. It goes by the mark alone and doesn't check whose that is. So exit code 0 of --quit is no proof
        /// that nothing runs any more: who has to be sure of that looks at the processes, as Stop-Worker in vibe-worker-setup.ps1 does.
        /// </summary>
        internal static bool IsMarked(int pid)
        {
            try { using (EventWaitHandle.OpenExisting(MarkOf(pid), EventWaitHandleRights.Synchronize)) return true; }
            catch (WaitHandleCannotBeOpenedException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
        }

        internal static void Give(int pid) { Signal.Give(NameFor(pid)); }
    }

    /// <summary>What a --open sets that isn't the icon itself: somebody wants the worker of the icon in this session.</summary>
    static class OpenSignal
    {
        const string Name = @"Local\VibeWorkerTray.Open";

        /// <summary>null when it can't be had.</summary>
        internal static EventWaitHandle Make() { return Signal.Make(Name, EventResetMode.AutoReset); }
        internal static void Give() { Signal.Give(Name); }
    }

    static class Signal
    {
        /// <summary>An event for which only SYSTEM, administrators and this program's own account have rights. null when that can't be had.</summary>
        internal static EventWaitHandle Make(string name, EventResetMode resets)
        {
            EventWaitHandleSecurity who = new EventWaitHandleSecurity();
            foreach (SecurityIdentifier sid in new SecurityIdentifier[] {
                new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
                new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
                WindowsIdentity.GetCurrent().User })
                who.AddAccessRule(new EventWaitHandleAccessRule(sid, EventWaitHandleRights.FullControl, AccessControlType.Allow));
            bool isNew = false;
            EventWaitHandle made = null;
            try { made = new EventWaitHandle(false, resets, name, out isNew, who); }
            catch (UnauthorizedAccessException) { }
            catch (WaitHandleCannotBeOpenedException) { }
            if (isNew) return made;
            // One that was there before has a list of its own.
            if (made != null) made.Dispose();
            return null;
        }

        internal static void Give(string name)
        {
            try { using (EventWaitHandle its = EventWaitHandle.OpenExisting(name, EventWaitHandleRights.Modify)) its.Set(); }
            catch (WaitHandleCannotBeOpenedException) { } // whoever hears it has just started, or ended
            catch (UnauthorizedAccessException) { }       // another account's
        }
    }

    /// <summary>--quit</summary>
    static class Quit
    {
        const int WaitMs = 10000;
        static EventWaitHandle mark; // for as long as this runs

        internal static int Run()
        {
            // An administrator sees with it what programs of other accounts these are. Others don't have it, and see their own.
            try { Process.EnterDebugMode(); } catch (Win32Exception) { }
            int own = Process.GetCurrentProcess().Id;
            string folder = Path.GetDirectoryName(FileOf(own));
            mark = QuitSignal.Mark();
            Stopwatch since = Stopwatch.StartNew();
            for (;;)
            {
                List<int> icons = From(folder, "VibeWorkerTray");
                icons.Remove(own);
                // Each time anew: one can just have started.
                foreach (int pid in icons) QuitSignal.Give(pid);
                // Another --quit isn't waited for. (It has been told like the rest, which means nothing to it: so no mark keeps an icon from hearing it.)
                icons.RemoveAll(QuitSignal.IsMarked);
                if (icons.Count == 0 && From(folder, "vibe-worker").Count == 0) return 0;
                if (since.ElapsedMilliseconds > WaitMs) return 1;
                Thread.Sleep(200);
            }
        }

        /// <summary>The processes of that name from this folder, and those of which Windows doesn't say to this account where they are from.</summary>
        static List<int> From(string folder, string name)
        {
            List<int> found = new List<int>();
            foreach (Process p in Process.GetProcessesByName(name))
            {
                using (p)
                {
                    string file = FileOf(p.Id);
                    if (file == null || (file != "" && String.Equals(Path.GetDirectoryName(file), folder, StringComparison.OrdinalIgnoreCase))) found.Add(p.Id);
                }
            }
            return found;
        }

        /// <summary>The program of a process: "" when it has ended, null when this account may not know.</summary>
        static string FileOf(int pid)
        {
            IntPtr process = Native.OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
            if (process == IntPtr.Zero) return Marshal.GetLastWin32Error() == 87 ? "" : null; // ERROR_INVALID_PARAMETER: no such process
            try
            {
                StringBuilder name = new StringBuilder(32768);
                int length = name.Capacity;
                return Native.QueryFullProcessImageName(process, 0, name, ref length) ? name.ToString() : null;
            }
            finally { Native.CloseHandle(process); }
        }
    }

    /* ------------------------------ the icon ------------------------------ */

    /// <summary>The worker's page on this PC: where it is, and what this program says and asks there.</summary>
    sealed class WorkerPage
    {
        /// <summary>One that is there answers in far less. (Before a sleep or a shutdown Windows doesn't wait longer than about 2 s either.)</summary>
        internal const int AnswerMs = 1500;
        const int LongestAnswer = 256 * 1024;
        static readonly string Folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Vibe Worker Page");
        internal static readonly string Logs = Path.Combine(Folder, "logs");

        readonly int port;
        readonly string startId;
        WorkerPage(int port, string startId) { this.port = port; this.startId = startId; }

        /// <summary>Another one each time that the worker starts.</summary>
        internal string StartId { get { return startId; } }

        string Origin { get { return "http://127.0.0.1:" + Line.Number(port); } }

        /// <summary>null: the worker hasn't said yet where it is.</summary>
        internal static WorkerPage Find()
        {
            try
            {
                Dictionary<string, object> said = Json.Read(Encoding.UTF8.GetString(BytesOf("page.json")));
                object port = Json.Of(said, "port");
                string startId = Json.Of(said, "startId") as string;
                return port is int && (int)port > 0 && (int)port < 65536 && !String.IsNullOrEmpty(startId) ? new WorkerPage((int)port, startId) : null;
            }
            catch (IOException) { return null; }
            catch (UnauthorizedAccessException) { return null; }
        }

        /// <summary>The key of the page. null: this account may not read it. An IOException: there is none.</summary>
        static byte[] Key()
        {
            try { return BytesOf(@"key\page.key"); }
            catch (UnauthorizedAccessException) { return null; }
        }
        internal static bool IsKeyClosed()
        {
            try { return Key() == null; }
            catch (IOException) { return false; }
        }

        /// <summary>The worker and setup can write the file meanwhile: they aren't to be kept from that.</summary>
        static byte[] BytesOf(string file)
        {
            using (FileStream from = new FileStream(Path.Combine(Folder, file), FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (MemoryStream all = new MemoryStream())
            {
                from.CopyTo(all);
                return all.ToArray();
            }
        }

        /// <summary>
        /// The address for the browser, as soon as the worker answers there: with a ticket, once it has shown that it has the key, too, for another program can have
        /// taken the port. Without one where this account may not read the key: such a page can be looked at, and has Pause. null: the worker doesn't answer.
        /// </summary>
        internal static string Address()
        {
            WorkerPage page = Find();
            if (page == null) return null;
            byte[] key;
            try { key = Key(); }
            catch (IOException) { return null; }
            if (key != null) return page.HasKey(key) ? page.Origin + "/#ticket=" + page.Ticket(key) : null;
            return Json.Of(Json.Read(page.Ask("GET", "/local/state", null, null, AnswerMs)), "startId") as string == page.startId ? page.Origin + "/" : null;
        }
        internal static bool HasTicket(string address) { return address != null && Regex.IsMatch(address, @"^http://127\.0\.0\.1:\d{1,5}/#ticket=[\w.-]{1,200}\z"); }

        bool HasKey(byte[] key)
        {
            string challenge = Proof.NewNonce();
            string said = Json.Of(Json.Read(Ask("GET", "/local/hello?c=" + challenge, null, null, AnswerMs)), "proof") as string;
            return said == Proof.OfHello(key, port, challenge);
        }
        string Ticket(byte[] key)
        {
            long now = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds;
            return Proof.Ticket(key, startId, port, now, Proof.NewNonce());
        }

        /// <summary>Says how this session is used. null: nobody answers.</summary>
        internal static Answer Tell(string report)
        {
            WorkerPage page = Find();
            return page == null ? null : Answer.From(Json.Read(page.Ask("POST", "/local/session", report, null, AnswerMs)));
        }

        internal static bool Pause(bool on)
        {
            WorkerPage page = Find();
            return page != null && page.Ask("POST", "/local/pause", "{\"on\":" + Line.Word(on) + "}", null, AnswerMs) != null;
        }

        /// <summary>
        /// Lets the worker leave its server for good. True: that has forgotten this PC, or there was none to tell. False also when that can't be said within this time.
        /// </summary>
        internal static bool Leave(int withinMs)
        {
            Stopwatch since = Stopwatch.StartNew();
            Func<int> left = delegate { return Math.Max(1, Math.Min(AnswerMs, withinMs - (int)since.ElapsedMilliseconds)); };
            WorkerPage page = Find();
            byte[] key;
            try { key = Key(); }
            catch (IOException) { return false; }
            if (page == null || key == null || !page.HasKey(key)) return false;
            string secret = page.Secret(key, left());
            if (secret == null) return false;
            Func<Dictionary<string, object>> look = delegate { return Json.Read(page.Ask("GET", "/local/state", null, secret, left())); };
            Dictionary<string, object> before = look();
            if (before == null) return false;
            // (It has a status when a server is paired. Without one the server before it counts, which may not have heard that this PC has left it.)
            if (Json.Of(before, "status") == null) return !false.Equals(Json.Of(Json.Of(before, "full") as Dictionary<string, object>, "leaveHeard"));
            if (page.Ask("POST", "/local/do/forget", "{}", secret, left()) == null) return false;
            while (since.ElapsedMilliseconds < withinMs)
            {
                object heard = Json.Of(Json.Of(look(), "full") as Dictionary<string, object>, "leaveHeard");
                if (heard is bool) return (bool)heard;
                Thread.Sleep(50);
            }
            return false;
        }

        /// <summary>With it this program may change something there, as a tab of the browser does. null: it gets none.</summary>
        string Secret(byte[] key, int ms)
        {
            return Json.Of(Json.Read(Ask("POST", "/local/open", "{\"ticket\":\"" + Ticket(key) + "\"}", null, ms)), "secret") as string;
        }

        /// <summary>The page, once it has shown that it has the key. null: this account may not read that, or the worker doesn't answer.</summary>
        static WorkerPage Proven(out byte[] key)
        {
            WorkerPage page = Find();
            key = null;
            try { key = Key(); }
            catch (IOException) { }
            return page != null && key != null && page.HasKey(key) ? page : null;
        }

        /// <summary>Chooses there how the worker runs, as somebody does it on the page. False: nobody has heard that, or it was refused.</summary>
        internal static bool Choose(bool tray)
        {
            byte[] key;
            WorkerPage page = Proven(out key);
            string secret = page == null ? null : page.Secret(key, AnswerMs);
            return secret != null && page.Ask("POST", "/local/do/mode", "{\"mode\":\"" + Chosen.Word(tray) + "\"}", secret, AnswerMs) != null;
        }

        /// <summary>Says what the graphics cards do in this session.</summary>
        internal static void TellCards(string cards)
        {
            byte[] key;
            WorkerPage page = Proven(out key);
            if (page != null) page.Ask("POST", "/local/cards", cards, null, AnswerMs, page.Ticket(key));
        }

        /// <summary>What is answered. null: nobody does in this time, or it is refused.</summary>
        string Ask(string method, string at, string body, string secret, int ms, string ticket = null)
        {
            Stopwatch since = Stopwatch.StartNew();
            HttpWebRequest ask = (HttpWebRequest)WebRequest.Create(Origin + at);
            ask.Method = method;
            ask.Proxy = null;
            ask.KeepAlive = false;
            ask.AllowAutoRedirect = false;
            ask.Timeout = ask.ReadWriteTimeout = ms;
            // (What has no address of its own, as a page in a browser has, says with this that it is a program.)
            ask.Headers["x-vibe-worker"] = "1";
            if (secret != null) ask.Headers["x-vibe-tab"] = secret;
            if (ticket != null) ask.Headers["x-vibe-ticket"] = ticket;
            try
            {
                if (body != null)
                {
                    byte[] bytes = Encoding.UTF8.GetBytes(body);
                    ask.ServicePoint.Expect100Continue = false;
                    ask.ContentType = "application/json";
                    ask.ContentLength = bytes.Length;
                    using (Stream to = ask.GetRequestStream()) to.Write(bytes, 0, bytes.Length);
                }
                using (WebResponse answer = ask.GetResponse())
                using (Stream from = answer.GetResponseStream())
                using (MemoryStream all = new MemoryStream())
                {
                    byte[] piece = new byte[8192];
                    for (int n; (n = from.Read(piece, 0, piece.Length)) > 0; )
                    {
                        all.Write(piece, 0, n);
                        if (all.Length > LongestAnswer || since.ElapsedMilliseconds > ms) return null;
                    }
                    return Encoding.UTF8.GetString(all.ToArray());
                }
            }
            catch (WebException) { return null; }
            catch (IOException) { return null; }
        }
    }

    /// <summary>
    /// What is worked out with the key of the page, which itself never leaves this program: HMAC-SHA256 as base64url without "=". The worker works out the same bytes
    /// (worker/pageKeys.ts), so what is signed here never changes.
    /// </summary>
    static class Proof
    {
        internal static string OfHello(byte[] key, int port, string challenge) { return Sign(key, "hello", Line.Number(port), challenge); }

        internal static string Ticket(byte[] key, string startId, int port, long ms, string nonce)
        {
            return "t1." + Line.Number(ms) + "." + nonce + "." + Sign(key, "ticket", startId, Line.Number(port), Line.Number(ms), nonce);
        }

        internal static string NewNonce()
        {
            byte[] bytes = new byte[16];
            using (RandomNumberGenerator chance = RandomNumberGenerator.Create()) chance.GetBytes(bytes);
            return Text(bytes);
        }

        static string Sign(byte[] key, params string[] lines)
        {
            using (HMACSHA256 hmac = new HMACSHA256(key)) return Text(hmac.ComputeHash(Encoding.UTF8.GetBytes(String.Join("\n", lines))));
        }
        internal static string Text(byte[] bytes) { return Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_'); }
    }

    static class Json
    {
        /// <summary>null: it is no object.</summary>
        internal static Dictionary<string, object> Read(string text)
        {
            if (text == null) return null;
            try { return new JavaScriptSerializer().DeserializeObject(text) as Dictionary<string, object>; }
            catch (ArgumentException) { return null; }
            catch (InvalidOperationException) { return null; }
        }
        internal static object Of(Dictionary<string, object> o, string member)
        {
            object its;
            return o != null && o.TryGetValue(member, out its) ? its : null;
        }
    }

    /// <summary>What the worker answers to each report (worker/pageData.ts SessionAnswer), field by field: another program can have taken its port.</summary>
    sealed class Answer
    {
        internal string State, Message, Server;
        internal int Films;
        internal bool Paused, OnlyWhenUnused, TryCards;
        /// <summary>Somebody has chosen on the page that it runs as a tray app (true) or in the background (false), and it doesn't yet.</summary>
        internal bool? ToTray;
        /// <summary>Which choice that is: another one each time that somebody chooses. null: nobody has, since the worker started.</summary>
        internal string Choice;

        /// <summary>null: that is none.</summary>
        internal static Answer From(Dictionary<string, object> said)
        {
            string state = Json.Of(said, "state") as string;
            if (state == null) return null;
            Answer a = new Answer();
            a.State = state;
            a.Message = Json.Of(said, "message") as string;
            string server = Regex.Replace(Json.Of(said, "serverName") as string ?? "", @"\p{C}", "").Trim();
            a.Server = server == "" ? "The server" : Cut(server, 60);
            object films = Json.Of(said, "films");
            a.Films = films is int ? (int)films : 0;
            a.Paused = true.Equals(Json.Of(said, "paused"));
            a.OnlyWhenUnused = true.Equals(Json.Of(said, "onlyWhenUnused"));
            a.TryCards = true.Equals(Json.Of(said, "tryCards"));
            string to = Json.Of(said, "switchTo") as string;
            a.ToTray = to == Chosen.Word(true) ? true : to == Chosen.Word(false) ? false : (bool?)null;
            a.Choice = Json.Of(said, "choice") as string;
            return a;
        }

        internal string Words
        {
            get
            {
                switch (State)
                {
                    case "setup": return "Not set up yet";
                    case "removed": return "Removed by an admin";
                    case "unknown": return Server + " doesn't recognise this computer any more";
                    case "changed": return Server + " was set up again, or another computer is posing as it";
                    case "twice": return "Another computer uses the same pairing";
                    case "versions": return "Vibe Worker and " + Server + " have versions that don't fit";
                    case "broken": return "Can't convert on this computer yet";
                    case "away": return "Can't reach the server";
                    case "paused": return "Paused";
                    case "battery": return "On battery";
                    case "inUse": return "Waiting because somebody uses this computer";
                    case "testing": return "Testing this computer";
                    case "converting": return Films == 1 ? "Converting 1 film" : "Converting " + Line.Number(Films) + " films";
                    case "update": return "Update ready";
                    case "ready": return "Ready";
                    default: return "Running"; // a word of a later version
                }
            }
        }

        /// <summary>For somebody who doesn't look. null: nothing.</summary>
        internal string News
        {
            get
            {
                switch (Message)
                {
                    case "removed": return "An admin has removed this computer from " + Server + ". It converts no more films.";
                    case "unknown": return Server + " doesn't recognise this computer any more. Open Vibe Worker.";
                    case "changed": return Server + " was set up again, or another computer is posing as it. Open Vibe Worker.";
                    case "update": return "The update of Vibe Worker didn't work. It is tried again tomorrow.";
                    default: return null;
                }
            }
        }

        internal static string Cut(string text, int most) { return text.Length > most ? text.Substring(0, most - 1) + "\u2026" : text; }
    }

    /// <summary>
    /// For how long nobody has used a session. Windows says when somebody last has, but in milliseconds of 32 bits, which begin again at 0 after 49.7 days. So that
    /// moment is kept for as long as Windows names the same one: a PC that nobody touches for months stays one that nobody uses.
    /// </summary>
    sealed class IdleClock
    {
        const uint AheadMs = 24 * 60 * 60 * 1000;
        bool any;
        uint tick;
        long used;

        /// <summary>`now`: the milliseconds since Windows started. `last`: what Windows says of the last use, the lower 32 bits of such a number.</summary>
        internal long Ms(long now, uint last)
        {
            lock (this)
            {
                if (!any || last != tick)
                {
                    any = true;
                    tick = last;
                    uint ago = unchecked((uint)now - last);
                    // (A little in the future: programs that press keys can say any time. That is now.)
                    used = ago > UInt32.MaxValue - AheadMs ? now : now - ago;
                }
                return Math.Max(0, now - used);
            }
        }
    }

    /// <summary>How the session of this program is used.</summary>
    static class OwnSession
    {
        internal static readonly int Id = Process.GetCurrentProcess().SessionId;
        static readonly IdleClock idle = new IdleClock();

        /// <summary>`going`: "sleep", "shutdown" or null.</summary>
        internal static string Report(string going)
        {
            return "{\"session\":" + Line.Number(Id) + ",\"idleMs\":" + Line.Number(IdleMs()) + ",\"fullScreen\":" + Line.Word(FullScreen()) +
                ",\"locked\":" + Line.Word(Sessions.IsLocked(Id) == true) + ",\"remote\":" + Line.Word(Remote()) + (going == null ? "" : ",\"going\":\"" + going + "\"") + "}";
        }

        static long IdleMs()
        {
            Native.LastInput last = new Native.LastInput();
            last.Size = (uint)Marshal.SizeOf(typeof(Native.LastInput));
            return Native.GetLastInputInfo(ref last) ? idle.Ms((long)Native.GetTickCount64(), last.Tick) : 0;
        }

        static bool FullScreen()
        {
            int state;
            if (Native.SHQueryUserNotificationState(out state) == 0)
            {
                if (state == 1) return false;              // QUNS_NOT_PRESENT: nobody sees it
                if (state >= 2 && state <= 4) return true; // QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN, QUNS_PRESENTATION_MODE
            }
            IntPtr window = Native.GetForegroundWindow();
            Native.Rect its;
            if (window == IntPtr.Zero || IsDesktop(window) || !Native.GetWindowRect(window, out its)) return false;
            Rectangle screen = Screen.FromHandle(window).Bounds;
            return Rectangle.FromLTRB(its.Left, its.Top, its.Right, its.Bottom).Contains(screen);
        }

        /// <summary>After a click on it the desktop is the window in front, too: one of these two.</summary>
        static bool IsDesktop(IntPtr window)
        {
            StringBuilder name = new StringBuilder(64);
            Native.GetClassName(window, name, name.Capacity);
            return window == Native.GetShellWindow() || window == Native.GetDesktopWindow() || name.ToString() == "Progman" || name.ToString() == "WorkerW";
        }

        internal static bool Remote()
        {
            using (RegistryKey key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Control\Terminal Server"))
            {
                return IsAfar(Id, Sessions.IsActive(Id), SystemInformation.TerminalServerSession, key == null ? null : key.GetValue("GlassSessionId"));
            }
        }

        internal static bool IsAfar(int id, bool active, bool byRemoteDesktop, object atScreen)
        {
            // (After "Switch user" this session isn't the one at the screen, and nobody uses it from afar either. Nor does anybody once
            // Remote Desktop is closed, though Windows goes on calling it a session of that.)
            if (!active) return false;
            // (With RemoteFX and the like Windows doesn't call it one: then this is not the session at the screen.)
            return byRemoteDesktop || atScreen is int && (int)atScreen != id;
        }
    }

    /// <summary>How Vibe Worker runs on this PC, as setup has stored it. Only administrators write there. It is read anew each time, for setup can change it meanwhile.</summary>
    static class Chosen
    {
        static object Of(string name)
        {
            using (RegistryKey key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Vibe Worker")) return key == null ? null : key.GetValue(name);
        }

        internal static bool Tray { get { return 0.Equals(Of("ServiceMode")); } }
        /// <summary>This is the person at setup, in whose session it runs as a tray app.</summary>
        internal static bool ByMe { get { return Me.Equals(Of("TrayUser")); } }
        /// <summary>Somebody is known as that person. (Setup that SYSTEM has run knows nobody.)</summary>
        internal static bool HasPerson { get { return !String.IsNullOrEmpty(Of("TrayUser") as string); } }
        internal static bool ForMe { get { return Tray && ByMe; } }
        internal static bool ForAnother { get { return Tray && !ByMe; } }

        internal static readonly string Me = OwnSid();
        static string OwnSid()
        {
            using (WindowsIdentity me = WindowsIdentity.GetCurrent()) return me.User.Value;
        }

        internal static string Word(bool tray) { return tray ? "tray" : "background"; }
    }

    /// <summary>vibe-worker.exe, as a program that this one starts, in this session and as this person.</summary>
    static class WorkerProgram
    {
        const int CardsMs = 60000;
        /// <summary>Each test of the cards has a folder with this name and one more word, for its answer and for all that the worker writes meanwhile.</summary>
        const string CardsFolder = "vibe-worker-cards-";

        internal static ProcessStartInfo With(string arguments)
        {
            ProcessStartInfo start = new ProcessStartInfo(Path.Combine(Application.StartupPath, "vibe-worker.exe"), arguments);
            start.UseShellExecute = false;
            start.CreateNoWindow = true;
            start.WorkingDirectory = Environment.SystemDirectory; // not the program folder, which an update has to have for itself
            return start;
        }

        /// <summary>Tries the graphics cards here, and tells the worker what they do. When that can't be said it hears of no card, and doesn't ask again.</summary>
        internal static void TryCards(int withinMs = CardsMs)
        {
            RemoveOldTests();
            string folder = Path.Combine(Path.GetTempPath(), CardsFolder + Guid.NewGuid().ToString("N"));
            string file = Path.Combine(folder, "cards.json");
            string said = null;
            try
            {
                Directory.CreateDirectory(folder);
                using (Process p = Process.Start(With("--test-cards \"" + file + "\"")))
                {
                    if (p.WaitForExit(withinMs)) said = File.ReadAllText(file);
                    else EndWithAllOfIts(p);
                }
            }
            catch (Win32Exception) { }
            catch (InvalidOperationException) { } // it has ended just now
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            // (What was ended just now can keep its files for another moment.)
            for (int i = 0; i < 20 && !IsRemoved(folder); i++) Thread.Sleep(200);
            WorkerPage.TellCards(Json.Read(said) == null ? "{\"cards\":[]}" : said);
        }

        /// <summary>Ends it hard, and first what it has started: a converter that hangs would go on without it.</summary>
        static void EndWithAllOfIts(Process p)
        {
            ProcessStartInfo end = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "taskkill.exe"), "/F /T /PID " + Line.Number(p.Id));
            end.UseShellExecute = false;
            end.CreateNoWindow = true;
            try { using (Process its = Process.Start(end)) its.WaitForExit(10000); }
            finally { if (!p.WaitForExit(1000)) p.Kill(); }
        }

        /// <summary>Takes away the folders of tests that nobody has ended, as when the PC went off. (One that is younger can still be at work, in another session.)</summary>
        static void RemoveOldTests()
        {
            try
            {
                foreach (string folder in Directory.GetDirectories(Path.GetTempPath(), CardsFolder + "*"))
                {
                    if (Directory.GetLastWriteTimeUtc(folder) < DateTime.UtcNow.AddMinutes(-10)) IsRemoved(folder);
                }
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
        static bool IsRemoved(string folder)
        {
            try { Directory.Delete(folder, true); }
            catch (DirectoryNotFoundException) { }
            catch (IOException) { return false; }
            catch (UnauthorizedAccessException) { return false; }
            return true;
        }
    }

    /// <summary>
    /// As a tray app: the worker, which the icon of the person at setup starts, and starts again when it ends. The icon holds the worker's input open. When that ends,
    /// the worker says goodbye to its server and ends, too: so it goes with the icon, however that one goes.
    /// </summary>
    sealed class OwnWorker
    {
        /// <summary>After so many ends within this time it isn't started any more, until somebody opens it.</summary>
        const int MostEnds = 5, WithinMs = 30000;
        const int AgainMs = 1000;
        /// <summary>So long after Windows began to end the session it is taken for cancelled, once Windows isn't at it any more.</summary>
        const int CancelledMs = 30000;

        readonly ConsoleLog log = new ConsoleLog();
        readonly Stopwatch clock = Stopwatch.StartNew();
        readonly Queue<long> ends = new Queue<long>();
        readonly System.Threading.Timer again;
        Process its;
        bool leaves, held;
        /// <summary>When Windows has said that the session ends, by the clock. null: it hasn't, or that is over.</summary>
        long? endsSince;

        internal OwnWorker() { again = new System.Threading.Timer(delegate { See(); }); }

        internal bool GivenUp { get { lock (ends) return ends.Count >= MostEnds; } }

        /// <summary>
        /// Starts it when it is to run here and doesn't, and lets it go when it isn't to any more. While Windows ends the session none is started: programs are ended before
        /// the icon is. `byHand`: somebody is at it, so Windows isn't.
        /// </summary>
        internal void See(bool byHand = false)
        {
            lock (this)
            {
                bool goesOn = !byHand && SessionEnd.GoesOn;
                if (endsSince != null && !goesOn && (byHand || clock.ElapsedMilliseconds - endsSince.Value > CancelledMs)) endsSince = null;
                bool wanted = !held && endsSince == null && Chosen.ForMe;
                if (its != null) { if (!wanted) LetGo(); }
                else if (wanted && !GivenUp && !goesOn) Start();
            }
        }

        /// <summary>Lets it go, and starts none until Release.</summary>
        internal void Hold()
        {
            lock (this)
            {
                held = true;
                if (its != null) LetGo();
            }
        }
        internal void Release()
        {
            lock (this) held = false;
            lock (ends) ends.Clear();
            See();
        }
        /// <summary>Somebody wants it to run.</summary>
        internal void TryAgain()
        {
            lock (ends) ends.Clear();
            See(true);
        }

        /// <summary>The session ends: lets it go, and waits until it has said goodbye, but not longer than this.</summary>
        internal void End(int withinMs)
        {
            Process p;
            lock (this)
            {
                endsSince = clock.ElapsedMilliseconds;
                p = its;
                if (p != null) LetGo();
            }
            if (p != null) p.WaitForExit(withinMs);
        }

        void LetGo()
        {
            if (leaves) return;
            leaves = true;
            try { its.StandardInput.Close(); }
            catch (IOException) { } // it has just ended
        }

        void Start()
        {
            ProcessStartInfo start = WorkerProgram.With("--tray");
            start.RedirectStandardInput = start.RedirectStandardOutput = start.RedirectStandardError = true;
            start.StandardOutputEncoding = start.StandardErrorEncoding = Encoding.UTF8;
            try
            {
                Process p = Process.Start(start);
                its = p;
                leaves = false;
                log.Write("[icon] Vibe Worker is started (process " + Line.Number(p.Id) + ")");
                DataReceivedEventHandler says = delegate(object from, DataReceivedEventArgs said) { if (said.Data != null) log.Write(said.Data); };
                p.OutputDataReceived += says;
                p.ErrorDataReceived += says;
                p.BeginOutputReadLine();
                p.BeginErrorReadLine();
                p.Exited += delegate { Ended(p); };
                p.EnableRaisingEvents = true;
            }
            catch (Win32Exception e)
            {
                log.Write("[icon] Vibe Worker can't be started: " + e.Message);
                NoteEnd();
            }
        }

        void Ended(Process p)
        {
            lock (this)
            {
                log.Write("[icon] Vibe Worker has ended with code " + Line.Number(p.ExitCode));
                its = null;
                if (!leaves) NoteEnd();
            }
            again.Change(AgainMs, Timeout.Infinite);
        }

        void NoteEnd()
        {
            lock (ends)
            {
                ends.Enqueue(clock.ElapsedMilliseconds);
                while (ends.Peek() < clock.ElapsedMilliseconds - WithinMs) ends.Dequeue();
                if (ends.Count >= MostEnds) log.Write("[icon] That was the " + Line.Number(MostEnds) + "th time within 30 s, so it isn't started again until somebody opens it");
            }
        }
    }

    /// <summary>What the worker writes to its console, in logs\worker-console.log. What ends it before its own log is written is only said there.</summary>
    sealed class ConsoleLog
    {
        const int LongestFile = 5 * 1024 * 1024;
        static readonly string file = Path.Combine(WorkerPage.Logs, "worker-console.log");

        internal void Write(string line)
        {
            lock (this)
            {
                try
                {
                    FileInfo there = new FileInfo(file);
                    if (there.Exists && there.Length > LongestFile)
                    {
                        File.Copy(file, file + ".1", true);
                        File.WriteAllText(file, "");
                    }
                    File.AppendAllText(file, DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture) + " " + line + Environment.NewLine);
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }
    }

    /// <summary>The icon next to the clock, one for each session: it reports how that is used, and shows how the worker is.</summary>
    sealed class TrayIcon
    {
        const int EveryMs = 5000;
        /// <summary>So long an icon that hears nothing takes the worker for one that is just starting.</summary>
        const int StartsMs = 60000;
        /// <summary>So long Windows is kept waiting for the goodbye of the worker when the session ends.</summary>
        const int GoodbyeMs = 1500;

        // What Windows calls for as long as this runs.
        static readonly Native.PowerCallback powerCallback = OnPower;
        static HiddenWindow window;

        readonly NotifyIcon icon = new NotifyIcon();
        readonly ToolStripMenuItem state, pause, settings, switches, closes;
        readonly SynchronizationContext ui;
        readonly System.Threading.Timer reports;
        readonly OwnWorker worker = new OwnWorker();
        /// <summary>1: Windows is asked, or setup's script is at work.</summary>
        int switching;
        /// <summary>The last choice on the page that was seen to (Answer.Choice): each is done once, and the same way to run chosen anew is another one.</summary>
        string choice;
        /// <summary>That choice has come to nothing, and the page hasn't taken that yet: it goes on saying what isn't so.</summary>
        volatile bool untold;
        /// <summary>The worker for which the graphics cards were tried here (WorkerPage.StartId). null: none asks for that.</summary>
        string triedFor;
        Stopwatch silent = Stopwatch.StartNew();
        Answer last;
        /// <summary>As the worker has said it last: it stays so while that doesn't answer.</summary>
        bool onlyWhenUnused;
        string told = Told.Read();
        OpenWindow opens, changes;

        internal readonly ContextMenuStrip Menu = new ContextMenuStrip();

        internal TrayIcon()
        {
            ToolStripMenuItem open = new ToolStripMenuItem("Open", null, delegate { Open(); });
            open.Font = new Font(open.Font, FontStyle.Bold);
            state = new ToolStripMenuItem("") { Enabled = false };
            pause = new ToolStripMenuItem("Pause", null, delegate { Pause(); });
            settings = new ToolStripMenuItem("Change settings\u2026", null, delegate { ChangeSettings(); });
            switches = new ToolStripMenuItem("", null, delegate { Switch(!Chosen.Tray); });
            closes = new ToolStripMenuItem("", null, delegate { Close(); });
            Menu.Items.AddRange(new ToolStripItem[] {
                state, new ToolStripSeparator(), open, settings, pause, switches, new ToolStripMenuItem("Open logs", null, delegate { Shell.OpenLogs(); }),
                new ToolStripSeparator(), closes });
            Menu.Opening += delegate
            {
                NameItems();
                settings.Visible = Permission.CanBeAsked();
                switches.Visible = Chosen.ByMe;
            };
            ui = SynchronizationContext.Current; // (Windows Forms has made it with the first control.)

            icon.Icon = Shell.OwnIcon();
            icon.ContextMenuStrip = Menu;
            icon.DoubleClick += delegate { Open(); };
            icon.BalloonTipClicked += delegate { Open(); };
            Show(null);
            icon.Visible = true;

            SessionEnd.BeTold(SessionEnd.Last); // (After the program beside the worker.)
            window = new HiddenWindow(delegate { WorkerPage.Tell(OwnSession.Report("shutdown")); worker.End(GoodbyeMs); }, delegate { worker.End(GoodbyeMs); });
            Native.PowerSubscriber subscriber = new Native.PowerSubscriber();
            subscriber.Callback = powerCallback;
            IntPtr registered;
            Native.PowerRegisterSuspendResumeNotification(2, ref subscriber, out registered);

            reports = new System.Threading.Timer(delegate { Report(); });
            reports.Change(0, Timeout.Infinite);
        }

        static uint OnPower(IntPtr context, uint type, IntPtr setting)
        {
            if (type == 4) WorkerPage.Tell(OwnSession.Report("sleep")); // PBT_APMSUSPEND
            return 0;
        }

        /// <summary>(Begun anew after each, so that they don't pile up when one takes long.)</summary>
        void Report()
        {
            worker.See();
            Answer answer = WorkerPage.Tell(OwnSession.Report(null));
            ui.Post(delegate { Show(answer); }, null);
            if (answer != null) Follow(answer);
            reports.Change(EveryMs, Timeout.Infinite);
        }

        /// <summary>What the worker asks for. Every icon hears it, and only that of the person at setup does it.</summary>
        void Follow(Answer answer)
        {
            bool anew = answer.Choice != choice;
            if (untold && (anew || answer.ToTray == null || WorkerPage.Choose(answer.ToTray == false))) untold = false;
            // (One that comes while another is being done waits for the next report.)
            if (anew && (answer.ToTray == null || !Chosen.ByMe || Switch(answer.ToTray == true))) choice = answer.Choice;

            WorkerPage page = answer.TryCards && Chosen.ByMe ? WorkerPage.Find() : null;
            if (!answer.TryCards) triedFor = null;
            if (page == null || page.StartId == triedFor) return;
            triedFor = page.StartId;
            ThreadPool.QueueUserWorkItem(delegate { WorkerProgram.TryCards(); });
        }

        /// <summary>
        /// Has setup's script change how the worker runs, for which Windows asks once. What starts when this person signs in is written here, never by the script: it can
        /// run as another account. It is written so that there never are two such entries, this one and that for everybody. False: it is at that already.
        /// </summary>
        bool Switch(bool tray)
        {
            if (Interlocked.Exchange(ref switching, 1) == 1) return false;
            untold = false;
            ThreadPool.QueueUserWorkItem(delegate
            {
                bool started = Autostart.IsOn();
                bool permitted = false;
                bool done = Permission.RunSetup("-Mode " + Chosen.Word(tray) + " -Person " + Chosen.Me, delegate
                {
                    permitted = true;
                    if (tray) return;
                    // Now it can still say goodbye. The script ends it hard.
                    worker.Hold();
                    Autostart.Set(false);
                });
                if (done && tray) Autostart.Set(true);
                if (!done)
                {
                    if (permitted && !tray && started) Autostart.Set(true);
                    untold = !WorkerPage.Choose(!tray); // (Then it is told again with the next reports: Follow.)
                    ui.Post(delegate { icon.ShowBalloonTip(20000, "Vibe Worker", "Nothing was changed.", ToolTipIcon.Info); }, null);
                }
                worker.Release();
                Interlocked.Exchange(ref switching, 0);
            });
            return true;
        }

        void NameItems()
        {
            switches.Text = Chosen.Tray ? "Run in the background\u2026" : "Run as a tray app\u2026";
            closes.Text = Chosen.ForMe ? "Exit" : "Close this icon";
        }

        /// <summary>null: the worker hasn't answered. Gives what Windows shows beside the icon; null: nothing.</summary>
        internal string Show(Answer answer)
        {
            if (answer != null)
            {
                silent = Stopwatch.StartNew();
                onlyWhenUnused = answer.OnlyWhenUnused;
            }
            last = answer;
            NameItems();
            string words = answer != null ? answer.Words : Chosen.ForAnother ? "Not running"
                : silent.ElapsedMilliseconds < StartsMs && !worker.GivenUp ? "Starting\u2026" : "Vibe Worker doesn't answer";
            state.Text = words.Replace("&", "&&"); // (One alone would underline the next letter.)
            icon.Text = Answer.Cut("Vibe Worker - " + words, 63); // the most that Windows Forms takes
            pause.Enabled = answer != null;
            pause.Text = answer != null && answer.Paused ? "Go on" : "Pause";
            if (answer == null || answer.State == "away") return null; // (That says nothing of what it was told before.)
            string news = answer.News;
            string message = news == null ? null : answer.Message;
            // ("broken" goes before "away", so without a message it says nothing of that either.)
            if (message == told || (message == null && answer.State == "broken")) return null;
            told = message;
            Told.Write(message);
            if (news != null) icon.ShowBalloonTip(20000, "Vibe Worker", news, ToolTipIcon.Warning);
            return news;
        }

        /// <summary>Somebody wants to open the page: a worker that was given up is started again.</summary>
        internal void TryAgain() { worker.TryAgain(); }

        internal void Open()
        {
            ThreadPool.QueueUserWorkItem(delegate { TryAgain(); });
            opens = OneOf(opens, null);
        }
        void ChangeSettings() { changes = OneOf(changes, Permission.Ask); }

        static OpenWindow OneOf(OpenWindow its, Asks asks)
        {
            if (its == null || its.IsDisposed) return new OpenWindow(asks);
            its.Activate();
            return its;
        }

        void Pause()
        {
            bool on = last != null && !last.Paused;
            ThreadPool.QueueUserWorkItem(delegate { if (WorkerPage.Pause(on)) reports.Change(0, Timeout.Infinite); });
        }

        void Close()
        {
            // (As a tray app the worker goes, too.)
            if (!Chosen.ForMe && onlyWhenUnused && MessageBox.Show(
                "Vibe Worker converts only while nobody uses this computer. Without this icon it can't tell, so the computer counts as in use for as long as somebody is " +
                "signed in, and no films are converted then.\n\nClose the icon all the same?", "Vibe Worker", MessageBoxButtons.YesNo, MessageBoxIcon.Question,
                MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            End();
        }

        /// <summary>--quit: when that is for an update, the icon is to be there again afterwards.</summary>
        internal void Quit() { Quit(Updater.LeaveScript); }

        /// <summary>
        /// All of it takes 9 s at most, whatever Windows is busy with: after 10 s --quit gives up, and setup ends the icon by force. What starts a program has no limit of
        /// its own, so `leaveScript` gets a thread, and nearly all of that time.
        /// </summary>
        internal void Quit(ThreadStart leaveScript)
        {
            worker.Hold(); // (It has heard of --quit itself, and isn't to be started again.)
            Thread leaves = new Thread(leaveScript);
            leaves.IsBackground = true;
            leaves.Start();
            leaves.Join(7000);
            ui.Post(delegate { End(); }, null);
            Thread.Sleep(2000);
            Line.End(); // the thread of the windows is busy with something else
        }

        void End()
        {
            icon.Dispose(); // else it stays there until somebody points at it
            Line.End();
        }
    }

    /// <summary>Has somebody permit something. False: that one has said no. `address`: that of the page, null when the worker doesn't answer.</summary>
    delegate bool Asks(out string address);

    /// <summary>
    /// Opens the page as soon as the worker answers. It shows itself only when that takes a moment, with "Starting…", and when nobody answers, after a minute.
    /// </summary>
    sealed class OpenWindow : Form
    {
        const int WaitMs = 60000, AtOnceMs = 500;
        /// <summary>Where only another person's icon starts the worker, nobody waits for one that is just starting.</summary>
        const int AnothersMs = 5000;
        readonly bool anothers = Chosen.ForAnother;
        readonly Button logs = new Button { Text = "Open logs", AutoSize = true };
        readonly Label text = new Label { Text = "Starting\u2026", AutoSize = true, MaximumSize = new Size(420, 0), Margin = new Padding(12, 16, 12, 12) };
        readonly FlowLayoutPanel buttons = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.RightToLeft, Dock = DockStyle.Fill, Margin = new Padding(6), Visible = false };
        readonly System.Windows.Forms.Timer shows = new System.Windows.Forms.Timer { Interval = AtOnceMs };

        /// <summary>`asks`: what still has to be permitted once the worker answers. null: nothing.</summary>
        internal OpenWindow(Asks asks)
        {
            Text = "Vibe Worker";
            Font = SystemFonts.MessageBoxFont;
            Icon = Shell.OwnIcon();
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            AutoSize = true;
            AutoSizeMode = AutoSizeMode.GrowAndShrink;
            MinimumSize = new Size(340, 0);

            Button close = new Button { Text = "Close", AutoSize = true };
            close.Click += delegate { Close(); };
            logs.Click += delegate { Shell.OpenLogs(); };
            buttons.Controls.AddRange(new Control[] { close, logs });
            TableLayoutPanel all = new TableLayoutPanel { AutoSize = true, ColumnCount = 1, Dock = DockStyle.Fill };
            all.Controls.Add(text);
            all.Controls.Add(buttons);
            Controls.Add(all);
            CancelButton = close;

            shows.Tick += delegate { shows.Stop(); Show(); Activate(); };
            shows.Start();
            SynchronizationContext ui = SynchronizationContext.Current;
            Thread waits = new Thread(delegate()
            {
                string address = null;
                int waitMs = anothers ? AnothersMs : WaitMs;
                for (Stopwatch since = Stopwatch.StartNew(); !IsDisposed && (address = WorkerPage.Address()) == null && since.ElapsedMilliseconds < waitMs; ) Thread.Sleep(500);
                bool permitted = true;
                if (asks != null && address != null && !IsDisposed)
                {
                    ui.Post(delegate { shows.Stop(); }, null); // it isn't to come up beside Windows' question
                    permitted = asks(out address);
                }
                ui.Post(delegate { if (permitted) Found(address); else Dispose(); }, null);
            });
            waits.IsBackground = true;
            waits.Start();
        }

        void Found(string address)
        {
            if (IsDisposed) return; // somebody has closed it
            shows.Stop();
            if (address != null)
            {
                Shell.OpenBrowser(address);
                Dispose();
                return;
            }
            text.Text = anothers ? "Vibe Worker runs here only while the person who set it up is signed in." : "Vibe Worker didn't answer";
            logs.Visible = !anothers; // (They are for that person.)
            buttons.Visible = true;
            Show();
            Activate();
        }
    }

    /// <summary>What Windows opens or shows for this program.</summary>
    static class Shell
    {
        internal static void OpenBrowser(string address) { Start(new ProcessStartInfo(address)); }

        internal static void OpenLogs() { Start(new ProcessStartInfo("explorer.exe", "\"" + WorkerPage.Logs + "\"")); }

        static void Start(ProcessStartInfo what)
        {
            what.UseShellExecute = true;
            what.WorkingDirectory = Environment.SystemDirectory; // not the program folder, which an update has to have for itself
            try { using (Process.Start(what)) { } }
            catch (Win32Exception e) { MessageBox.Show(e.Message, "Vibe Worker", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        }

        /// <summary>
        /// A Windows PowerShell with nothing to see. Through the shell, for PowerShell does nothing without a console, and this program has none. In a folder of Windows:
        /// its own is to be free.
        /// </summary>
        internal static ProcessStartInfo PowerShell(string arguments)
        {
            ProcessStartInfo start = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
                "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden " + arguments);
            start.UseShellExecute = true;
            start.WindowStyle = ProcessWindowStyle.Hidden;
            start.WorkingDirectory = Environment.SystemDirectory;
            return start;
        }

        /// <summary>The one of this program, in the size that Windows has next to the clock.</summary>
        internal static Icon OwnIcon()
        {
            IntPtr[] small = new IntPtr[1];
            return Native.ExtractIconEx(Application.ExecutablePath, 0, null, small, 1) > 0 && small[0] != IntPtr.Zero ? Icon.FromHandle(small[0]) : SystemIcons.Application;
        }
    }

    /// <summary>
    /// For an administrator who isn't the person from setup: only with Windows' permission can that one read the key of the page. So this program starts itself once with
    /// that permission, only to make a ticket (--ticket). The browser is opened by the one without it.
    /// </summary>
    static class Permission
    {
        const string Pipe = "VibeWorkerTray.Ticket.";

        internal static bool CanBeAsked()
        {
            if (!WorkerPage.IsKeyClosed()) return false;
            // An administrator whose programs run without those rights.
            using (WindowsIdentity me = WindowsIdentity.GetCurrent())
                return me.HasClaim(ClaimTypes.DenyOnlySid, new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null).Value);
        }

        /// <summary>The address with the ticket (Asks).</summary>
        internal static bool Ask(out string address)
        {
            address = null;
            string name = Pipe + Guid.NewGuid().ToString("N");
            PipeSecurity who = new PipeSecurity();
            who.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User, PipeAccessRights.FullControl, AccessControlType.Allow));
            using (NamedPipeServerStream pipe = new NamedPipeServerStream(name, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 0, 0, who))
            {
                IAsyncResult comes = pipe.BeginWaitForConnection(null, null);
                try
                {
                    using (Process other = Process.Start(new ProcessStartInfo(Application.ExecutablePath, "--ticket " + name) { UseShellExecute = true, Verb = "runas" }))
                        while (!comes.AsyncWaitHandle.WaitOne(200)) if (other.HasExited && !comes.AsyncWaitHandle.WaitOne(0)) return true;
                }
                catch (Win32Exception e) { return e.NativeErrorCode != 1223; } // ERROR_CANCELLED: somebody has said no
                pipe.EndWaitForConnection(comes);
                string said = new StreamReader(pipe).ReadLine();
                if (WorkerPage.HasTicket(said)) address = said;
                return true;
            }
        }

        /// <summary>
        /// Runs setup's script, which lies beside this program and which only administrators can change, with Windows' permission. `permitted`: called once that is given.
        /// False: somebody has said no, or the script couldn't do it.
        /// </summary>
        internal static bool RunSetup(string arguments, Action permitted)
        {
            ProcessStartInfo start = Shell.PowerShell("-File \"" + Path.Combine(Application.StartupPath, "vibe-worker-setup.ps1") + "\" " + arguments);
            start.Verb = "runas";
            try
            {
                using (Process script = Process.Start(start))
                {
                    permitted();
                    script.WaitForExit();
                    return script.ExitCode == 0;
                }
            }
            catch (Win32Exception) { return false; }
        }

        /// <summary>--ticket</summary>
        internal static int Give(string name)
        {
            if (!Regex.IsMatch(name, "^" + Regex.Escape(Pipe) + @"[0-9a-f]{32}\z")) return 2;
            string address = WorkerPage.Address();
            if (!WorkerPage.HasTicket(address)) return 1;
            // (Whoever has the other end hears the address, and can do nothing in the name of this one.)
            using (NamedPipeClientStream pipe = new NamedPipeClientStream(".", name, PipeDirection.Out, PipeOptions.None, TokenImpersonationLevel.Anonymous))
            {
                try { pipe.Connect(5000); }
                catch (TimeoutException) { return 1; }
                using (StreamWriter to = new StreamWriter(pipe)) to.WriteLine(address);
            }
            return 0;
        }
    }

    /// <summary>The task that updates Vibe Worker. It ends all that runs from this folder, and nobody is there to start the icon again.</summary>
    static class Updater
    {
        const string Task = "Vibe Worker updater";

        /// <summary>
        /// Does nothing when the task doesn't run, or isn't there. Else it waits until that is over, an hour at most, and starts the icon then. (Where one runs already in
        /// this session, a second one ends at once.) That Windows doesn't say how the task is counts as "it may run": nobody else would bring the icon back.
        /// </summary>
        static string Script(string program)
        {
            // (PowerShell takes the curved ones for quotes, too.)
            return "$ErrorActionPreference = 'Stop'\n" +
                "function Test-Runs {\n" +
                "try { $tasks = New-Object -ComObject 'Schedule.Service'; $tasks.Connect(); $tasks.GetFolder('\\').GetTask('" + Task + "').State -eq 4 }\n" +
                // (0x80070002: there is no such task.)
                "catch { $_.Exception.GetBaseException().HResult -ne -2147024894 }\n" +
                "}\n" +
                "if (-not (Test-Runs)) { exit }\n" +
                "$until = (Get-Date).AddHours(1)\n" +
                "while ((Get-Date) -lt $until -and (Test-Runs)) { Start-Sleep 1 }\n" +
                "Start-Sleep 2\n" +
                "Start-Process -FilePath '" + Regex.Replace(program, "['\u2018\u2019\u201A\u201B]", "$0$0") + "'\n";
        }

        /// <summary>For an icon that is told to go: it can be for an update, and only the script has the time to look.</summary>
        internal static void LeaveScript()
        {
            try { using (Process.Start(Shell.PowerShell("-EncodedCommand " + Convert.ToBase64String(Encoding.Unicode.GetBytes(Script(Application.ExecutablePath)))))) { } }
            catch (Win32Exception) { } // then it comes back when somebody signs in or opens it
        }
    }

    /// <summary>
    /// The message that Windows has shown this person last, until what it is about has ended. It is kept for their account, for the icon begins anew at each sign-in and
    /// after each update. (The uninstaller takes it away.)
    /// </summary>
    static class Told
    {
        const string Key = @"Software\Vibe Worker", Name = "Told";

        /// <summary>null: there is none.</summary>
        internal static string Read()
        {
            using (RegistryKey key = Registry.CurrentUser.OpenSubKey(Key)) return key == null ? null : key.GetValue(Name) as string;
        }

        internal static void Write(string message)
        {
            try
            {
                if (message == null) Registry.CurrentUser.DeleteSubKey(Key, false);
                else using (RegistryKey key = Registry.CurrentUser.CreateSubKey(Key)) key.SetValue(Name, message);
            }
            catch (UnauthorizedAccessException) { } // (Whoever looks after this PC can have closed that: then it comes once more after the next sign-in.)
        }
    }

    /// <summary>--autostart: whether the icon starts when this person signs in.</summary>
    static class Autostart
    {
        const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run";

        internal static bool IsOn()
        {
            using (RegistryKey run = Registry.CurrentUser.OpenSubKey(Run)) return run != null && run.GetValue("Vibe Worker") != null;
        }

        internal static int Set(bool on)
        {
            try
            {
                using (RegistryKey run = Registry.CurrentUser.CreateSubKey(Run))
                {
                    if (on) run.SetValue("Vibe Worker", "\"" + Application.ExecutablePath + "\"");
                    else run.DeleteValue("Vibe Worker", false);
                }
                return 0;
            }
            catch (UnauthorizedAccessException) { return 1; } // (Whoever looks after this PC can have closed that. Setup goes on.)
        }
    }
}
