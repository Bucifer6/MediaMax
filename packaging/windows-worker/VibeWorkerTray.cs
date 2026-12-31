// VibeWorkerTray.exe: does for Vibe Worker what Node can't do on Windows. It lies beside vibe-worker.exe.
//
// Compiled with the C# compiler that comes with the .NET Framework (scripts/build-worker-installer.mjs), so it must stay C# 5:
// no string interpolation, no ?. operator. scripts/worker-tray-check.mjs tries it on a real Windows.
//
//   VibeWorkerTray.exe --watch    started by the worker, under its account, with nothing to see: keeps this PC awake, hears of
//                                 sleep and shutdown, and says what the worker can't ask Windows itself. Ends with its input.
//   VibeWorkerTray.exe --quit     tells every program of this name in this folder, in all sessions, to end. Exit code 0 when they
//                                 and vibe-worker.exe of this folder are gone, 1 when they aren't after 10 s.
//
// What setup calls as well, and what does nothing yet: --open and --autostart on|off end with 0, --leave ends with 1 (the server
// hasn't been told).
//
// The worker and --watch talk by lines, over input and output:
//   in    awake 1|0 · films <pid>,<pid> · done sleep · done shutdown
//   out   {"type":"hello","session":0,"sleepNotice":true,"sleepAfterS":1800}     sleepAfterS: on mains power, 0 = never, null = not known
//         {"type":"state","battery":false,"awake":true,"cpu":[[<pid>,<ms>]],"sessions":[[<id>,true|false|null]]}
//                                 every 2 s. cpu: the processor time of each film's program. sessions: those that somebody uses,
//                                 and whether they are locked (null = not known)
//         {"type":"sleep"} {"type":"wake"} {"type":"shutdown"} {"type":"quit"} {"type":"error","what":"awake"|"quit","code":<n>}
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Vibe Worker")]
[assembly: AssemblyProduct("Vibe Worker")]
[assembly: AssemblyDescription("Vibe Worker's part for Windows")]

namespace Vibe.WorkerTray
{
    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            string asked = args.Length == 1 ? args[0] : "";
            if (asked == "--watch") return Watch.Run();
            if (asked == "--quit") return Quit.Run();
            if (asked == "--open" || (args.Length == 2 && args[0] == "--autostart" && (args[1] == "on" || args[1] == "off"))) return 0;
            if (asked == "--leave") return 1;
            return 2;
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

        [StructLayout(LayoutKind.Sequential)]
        internal struct SessionInfo { public int Id; public IntPtr Station; public int State; }
        [DllImport("wtsapi32.dll", EntryPoint = "WTSEnumerateSessionsW", SetLastError = true)]
        internal static extern bool WTSEnumerateSessions(IntPtr server, int reserved, int version, out IntPtr list, out int count);
        [DllImport("wtsapi32.dll", EntryPoint = "WTSQuerySessionInformationW", SetLastError = true)]
        internal static extern bool WTSQuerySessionInformation(IntPtr server, int session, int what, out IntPtr answer, out int bytes);
        [DllImport("wtsapi32.dll")] internal static extern void WTSFreeMemory(IntPtr memory);
        [DllImport("kernel32.dll")] internal static extern int WTSGetActiveConsoleSessionId();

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
            // Told of a shutdown before the worker is (programs have 0x280): that one is ended without a word.
            Native.SetProcessShutdownParameters(0x3FF, 0);
            window = new HiddenWindow(shutdown.SayAndWait);

            Native.PowerSubscriber subscriber = new Native.PowerSubscriber();
            subscriber.Callback = powerCallback;
            IntPtr registered;
            // 2: by a callback, which needs no window and so works with nobody signed in.
            bool sleepNotice = Native.PowerRegisterSuspendResumeNotification(2, ref subscriber, out registered) == 0;

            Line.Say("{\"type\":\"hello\",\"session\":" + Line.Number(Process.GetCurrentProcess().SessionId) +
                ",\"sleepNotice\":" + Line.Word(sleepNotice) + ",\"sleepAfterS\":" + SleepAfter() + "}");

            quit = QuitSignal.Make();
            if (quit != null) ThreadPool.RegisterWaitForSingleObject(quit, delegate { Line.Say("{\"type\":\"quit\"}"); }, null, Timeout.Infinite, true);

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
                ",\"cpu\":[" + String.Join(",", FilmTimes()) + "],\"sessions\":[" + String.Join(",", Sessions.InUse()) + "]}");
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

    /// <summary>Never shown: Windows tells programs of a shutdown by their windows.</summary>
    sealed class HiddenWindow : NativeWindow
    {
        readonly Action onShutdown;

        internal HiddenWindow(Action onShutdown)
        {
            this.onShutdown = onShutdown;
            CreateParams p = new CreateParams();
            p.Caption = "Vibe Worker";
            CreateHandle(p);
        }

        protected override void WndProc(ref Message m)
        {
            // WM_ENDSESSION, when it really ends (wParam) and it isn't only somebody signing out (ENDSESSION_LOGOFF).
            if (m.Msg == 0x0016 && m.WParam != IntPtr.Zero && (m.LParam.ToInt64() & 0x80000000L) == 0) onShutdown();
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
                    if (s.State == 0) sessions.Add("[" + Line.Number(s.Id) + "," + Locked(s.Id) + "]"); // WTSActive
                }
            }
            finally { Native.WTSFreeMemory(list); }
            return sessions;
        }

        static string Locked(int id)
        {
            IntPtr answer;
            int bytes;
            if (!Native.WTSQuerySessionInformation(IntPtr.Zero, id, 25, out answer, out bytes)) return "null"; // WTSSessionInfoEx
            try
            {
                // WTSINFOEXW: the level (1), and from byte 8 on id, state and flags. Flags: 0 locked, 1 not locked, else unknown.
                if (bytes < 20 || Marshal.ReadInt32(answer) != 1) return "null";
                int flags = Marshal.ReadInt32(answer, 16);
                return flags == 0 ? "true" : flags == 1 ? "false" : "null";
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
        internal static EventWaitHandle Make()
        {
            EventWaitHandle made = MakeOwn(NameFor(Process.GetCurrentProcess().Id));
            if (made == null) Line.SayError("quit", 183); // ERROR_ALREADY_EXISTS
            return made;
        }

        /// <summary>Marks this program as a --quit. (Without its mark others take it for an icon, and wait for it too.)</summary>
        internal static EventWaitHandle Mark() { return MakeOwn(MarkOf(Process.GetCurrentProcess().Id)); }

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

        /// <summary>An event for which only SYSTEM, administrators and this program's own account have rights. null when that can't be had.</summary>
        static EventWaitHandle MakeOwn(string name)
        {
            EventWaitHandleSecurity who = new EventWaitHandleSecurity();
            foreach (SecurityIdentifier sid in new SecurityIdentifier[] {
                new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
                new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
                WindowsIdentity.GetCurrent().User })
                who.AddAccessRule(new EventWaitHandleAccessRule(sid, EventWaitHandleRights.FullControl, AccessControlType.Allow));
            bool isNew = false;
            EventWaitHandle made = null;
            try { made = new EventWaitHandle(false, EventResetMode.ManualReset, name, out isNew, who); }
            catch (UnauthorizedAccessException) { }
            catch (WaitHandleCannotBeOpenedException) { }
            if (isNew) return made;
            // One that was there before has a list of its own.
            if (made != null) made.Dispose();
            return null;
        }

        internal static void Give(int pid)
        {
            try { using (EventWaitHandle its = EventWaitHandle.OpenExisting(NameFor(pid), EventWaitHandleRights.Modify)) its.Set(); }
            catch (WaitHandleCannotBeOpenedException) { } // it has just started, or ended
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
}
