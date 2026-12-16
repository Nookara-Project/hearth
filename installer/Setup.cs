// Hearth's own installer window (Hearth was called Ike Desktop before 0.3.0). It downloads the newest electron-builder setup
// from cdn.nookara.cc (or, in an offline build, carries it appended after the exe, see build.mjs), runs it silently and shows the progress in
// Ike Desktop's look. The inner setup still does the real work (files, shortcuts, uninstaller,
// updates), so auto updates keep working exactly as before.
// Built with the C# 5 compiler that ships with Windows (.NET Framework 4.x), nothing to install.
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;

static class Program {
  [STAThread]
  static int Main(string[] args) {
    // Windows' uninstall entry points at this exe (resources\Hearth Uninstall.exe). When the setup
    // itself calls it during an update (/S ... _?=dir), just hand the call to the real uninstaller.
    foreach (var a in args) if (a == "/S" || a.StartsWith("_?=")) return Uninstall.Passthrough(args);
    if (Array.IndexOf(args, "--uninstall") >= 0 && Array.IndexOf(args, "--relocated") < 0) return Uninstall.Relocate(args);
    // test only: download the newest setup into a folder and check it, no window, nothing installed
    int dl = Array.IndexOf(args, "--download-test");
    if (dl >= 0 && dl + 1 < args.Length) {
      try {
        var t = new Setup(true);
        t.ReadFeed();
        string dest = System.IO.Path.Combine(args[dl + 1], t.webFile ?? "none.exe");
        var sw = Stopwatch.StartNew();
        t.Download(dest);
        File.WriteAllText(System.IO.Path.Combine(args[dl + 1], "result.txt"), "ok " + t.version + " " + t.webFile + " " + new FileInfo(dest).Length + " bytes in " + sw.Elapsed.TotalSeconds.ToString("0.0") + " s");
        return 0;
      } catch (Exception e) { File.WriteAllText(System.IO.Path.Combine(args[dl + 1], "result.txt"), "fail " + e.Message); return 1; }
    }
    var app = new Application();
    app.ShutdownMode = ShutdownMode.OnMainWindowClose;
    Setup s;
    try { s = new Setup(args); }
    catch (Exception e) {
      MessageBox.Show("This installer looks damaged. Download it again.\n\n" + e.Message, "Hearth Setup", MessageBoxButton.OK, MessageBoxImage.Error);
      return 1;
    }
    int code = app.Run(s.Window);
    if (Array.IndexOf(args, "--relocated") >= 0) Uninstall.ScheduleSelfDelete();
    return code;
  }
}

class Setup {
  public Window Window;
  string self, installedVersion;
  internal string version = "0.0.0";
  long payloadOffset, payloadLength, unpacked = 700L * 1024 * 1024;
  bool demo, offscreen, auto, busy, optionsOpen, uninstall, removedData, web;
  const string Feed = "https://cdn.nookara.cc/hearth/";
  internal string webFile, webSha;
  long webSize;
  string shots, dirArg;
  double target, shown;
  DispatcherTimer tick;
  string installedDir, oldDir;

  static readonly string[] Pages = { "PageWelcome", "PageInstall", "PageDone", "PageError" };

  internal Setup(bool headless) { web = true; } // --download-test only
  public Setup(string[] args) {
    for (int i = 0; i < args.Length; i++) {
      string a = args[i];
      if (a == "--demo") demo = true;
      else if (a == "--uninstall") uninstall = true;
      else if (a == "--offscreen") offscreen = true;
      else if (a == "--auto") auto = true;
      else if (a == "--shots" && i + 1 < args.Length) shots = args[++i];
      else if (a == "--dir" && i + 1 < args.Length) dirArg = args[++i];
    }
    self = Assembly.GetExecutingAssembly().Location;
    if (!ReadPayload() && !demo && !uninstall) throw new Exception("The app files are missing from this installer.");
    if (web && !demo && !uninstall) ReadFeed();

    using (var s = Res("ui.xaml")) Window = (Window)XamlReader.Load(s);
    Img("Bg").Source = Bitmap("bg.png");
    Img("Logo").Source = Bitmap("logo.png");
    try { Window.Icon = Bitmap("logo.png"); } catch { }
    if (offscreen) { Window.WindowStartupLocation = WindowStartupLocation.Manual; Window.Left = -4000; Window.Top = 80; Window.ShowInTaskbar = false; }

    string programs = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
    string def = System.IO.Path.Combine(programs, "Hearth");
    oldDir = System.IO.Path.Combine(programs, "Ike Desktop");
    string dir = dirArg ?? def;
    Box("DirBox").Text = dir;
    Box("DirBox").Loaded += delegate { Box("DirBox").CaretIndex = dir.Length; Box("DirBox").ScrollToEnd(); };
    DetectInstalled(dir);

    Text("Kicker").Text = (installedVersion != null ? (installedVersion == version ? "REINSTALL " : "UPDATE TO ") : "VERSION ") + version;
    Text("InstallText").Text = installedVersion != null ? (installedVersion == version ? "Reinstall" : "Update") : "Install";
    Text("SizeNote").Text = (web ? "Downloads about " + Math.Max(1, Math.Round((webSize > 0 ? webSize : unpacked / 2.6) / 1048576.0 / 10) * 10) + " MB. " : "About " + Math.Round(unpacked / 1048576.0 / 10) * 10 + " MB. ") + "No admin rights needed." + (installedVersion != null ? " You have " + installedVersion + " now." : "");

    if (uninstall) UninstallTexts(dir);
    Btn("CloseBtn").Click += delegate { if (!busy) Window.Close(); };
    Btn("MinBtn").Click += delegate { Window.WindowState = WindowState.Minimized; };
    Btn("OptionsBtn").Click += delegate { if (uninstall) Window.Close(); else ToggleOptions(); };
    Btn("BrowseBtn").Click += delegate { Browse(); };
    Btn("InstallBtn").Click += delegate { Start(); };
    Btn("RetryBtn").Click += delegate { ShowPage("PageWelcome"); };
    Btn("ErrCloseBtn").Click += delegate { Window.Close(); };
    Btn("DoneCloseBtn").Click += delegate { Window.Close(); };
    Btn("OpenBtn").Click += delegate { if (!uninstall) Launch(); Window.Close(); };
    Btn("InstallBtn").MouseEnter += delegate { Nudge(true); };
    Btn("InstallBtn").MouseLeave += delegate { Nudge(false); };
    Window.MouseLeftButtonDown += delegate(object o, MouseButtonEventArgs e) { if (e.ButtonState == MouseButtonState.Pressed) try { Window.DragMove(); } catch { } };
    Window.KeyDown += delegate(object o, KeyEventArgs e) {
      if (e.Key == Key.Escape && !busy) Window.Close();
      if (e.Key == Key.Enter && ((FrameworkElement)Find("PageWelcome")).Visibility == Visibility.Visible && !(Keyboard.FocusedElement is TextBox)) Start();
    };
    Window.Closing += delegate(object o, System.ComponentModel.CancelEventArgs e) { if (busy) e.Cancel = true; };
    Window.ContentRendered += delegate { Intro(); if (auto || shots != null) Script(); };

    tick = new DispatcherTimer(DispatcherPriority.Render) { Interval = TimeSpan.FromMilliseconds(15) };
    tick.Tick += delegate {
      shown += (target - shown) * 0.09;
      if (Math.Abs(target - shown) < 0.05) shown = target;
      Text("Pct").Text = (int)Math.Floor(shown) + "%";
      ((FrameworkElement)Find("Fill")).Width = 440 * shown / 100;
    };
  }

  // ---------- payload: [setup.exe][meta utf8][int32 metaLen][int64 setupLen]["IKEPAYLD"] ----------
  bool ReadPayload() {
    using (var f = File.OpenRead(self)) {
      if (f.Length < 64) return false;
      var tail = new byte[20];
      f.Seek(-20, SeekOrigin.End); Fill(f, tail);
      if (Encoding.ASCII.GetString(tail, 12, 8) != "IKEPAYLD") return false;
      int metaLen = BitConverter.ToInt32(tail, 0);
      long setupLen = BitConverter.ToInt64(tail, 4);
      var meta = new byte[metaLen];
      f.Seek(-20 - metaLen, SeekOrigin.End); Fill(f, meta);
      var parts = Encoding.UTF8.GetString(meta).Split('|');
      version = parts[0];
      if (parts.Length > 1) long.TryParse(parts[1], out unpacked);
      payloadLength = setupLen;
      payloadOffset = f.Length - 20 - metaLen - setupLen;
      web = setupLen == 0;
      return payloadOffset > 0;
    }
  }

  // latest.yml (electron-builder's update feed): the newest version and its setup file. If the feed can't be
  // reached now, the version built into this installer shows and the download tries again on Install.
  internal void ReadFeed() {
    try {
      string yml = Get(Feed + "latest.yml", 5000);
      foreach (var raw in yml.Split('\n')) {
        string line = raw.Trim();
        if (line.StartsWith("version:")) version = line.Substring(8).Trim().Trim('\'', '"');
        else if (line.StartsWith("- url:") && webFile == null) webFile = line.Substring(6).Trim().Trim('\'', '"');
        else if (line.StartsWith("sha512:") && webSha == null) webSha = line.Substring(7).Trim().Trim('\'', '"');
        else if (line.StartsWith("size:") && webSize == 0) long.TryParse(line.Substring(5).Trim(), out webSize);
      }
    } catch { }
  }
  static void Tls() {
    try { ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12 | (SecurityProtocolType)12288; } catch { ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12; }
  }
  static string Get(string url, int timeout) {
    Tls();
    var req = (HttpWebRequest)WebRequest.Create(url + "?t=" + DateTime.UtcNow.Ticks);
    req.Timeout = timeout; req.UserAgent = "Hearth-Installer"; req.AutomaticDecompression = DecompressionMethods.GZip;
    using (var res = req.GetResponse()) using (var r = new StreamReader(res.GetResponseStream())) return r.ReadToEnd();
  }
  // Downloads the setup into dest with progress from 1% to 30%, then checks it against latest.yml's sha512.
  internal void Download(string dest) {
    if (webFile == null) { ReadFeed(); if (webFile == null) throw new Exception("Couldn't reach cdn.nookara.cc to download Hearth. Check your internet connection and try again."); }
    if (webFile.IndexOf('/') >= 0 || webFile.IndexOf('\\') >= 0 || !webFile.EndsWith(".exe")) throw new Exception("The download list looks wrong. Try again later.");
    Tls();
    var req = (HttpWebRequest)WebRequest.Create(Feed + Uri.EscapeDataString(webFile));
    req.Timeout = 30000; req.ReadWriteTimeout = 60000; req.UserAgent = "Hearth-Installer";
    using (var res = (HttpWebResponse)req.GetResponse())
    using (var src = res.GetResponseStream())
    using (var dst = File.Create(dest))
    using (var sha = SHA512.Create()) {
      long total = res.ContentLength > 0 ? res.ContentLength : webSize, got = 0;
      var buf = new byte[1 << 16];
      var t0 = DateTime.Now; var shown = DateTime.MinValue;
      for (int n; (n = src.Read(buf, 0, buf.Length)) > 0;) {
        dst.Write(buf, 0, n);
        sha.TransformBlock(buf, 0, n, null, 0);
        got += n;
        if ((DateTime.Now - shown).TotalMilliseconds > 150 && total > 0) {
          shown = DateTime.Now;
          double secs = Math.Max(0.5, (DateTime.Now - t0).TotalSeconds), rate = got / secs;
          string eta = rate > 0 ? Math.Max(1, (int)Math.Ceiling((total - got) / rate)) + " s left" : "";
          Stage(1 + 29.0 * got / total, "Downloading", (got / 1048576) + " of " + (total / 1048576) + " MB \u00b7 " + (rate / 1048576).ToString("0.0") + " MB/s \u00b7 " + eta);
        }
      }
      sha.TransformFinalBlock(buf, 0, 0);
      if (total > 0 && got != total) throw new Exception("The download stopped part way. Try again.");
      if (!string.IsNullOrEmpty(webSha) && Convert.ToBase64String(sha.Hash) != webSha) throw new Exception("The download didn't match what cdn.nookara.cc lists. Try again.");
    }
  }

  static void Fill(Stream s, byte[] b) {
    int got = 0;
    while (got < b.Length) { int n = s.Read(b, got, b.Length - got); if (n <= 0) throw new IOException("unexpected end"); got += n; }
  }

  void DetectInstalled(string dir) {
    installedVersion = null; installedDir = null;
    string exe = System.IO.Path.Combine(dir, "Hearth.exe");
    if (!File.Exists(exe) && oldDir != null) exe = System.IO.Path.Combine(oldDir, "Ike Desktop.exe");
    if (!File.Exists(exe)) return;
    try { installedVersion = FileVersionInfo.GetVersionInfo(exe).ProductVersion; } catch { }
    if (string.IsNullOrEmpty(installedVersion)) installedVersion = "an older version";
    installedDir = dir;
  }

  // ---------- small helpers ----------
  static Stream Res(string name) { return Assembly.GetExecutingAssembly().GetManifestResourceStream(name); }
  static BitmapImage Bitmap(string name) {
    var bi = new BitmapImage();
    bi.BeginInit(); bi.StreamSource = Res(name); bi.CacheOption = BitmapCacheOption.OnLoad; bi.EndInit(); bi.Freeze();
    return bi;
  }
  object Find(string n) { return Window.FindName(n); }
  Image Img(string n) { return (Image)Find(n); }
  TextBlock Text(string n) { return (TextBlock)Find(n); }
  TextBox Box(string n) { return (TextBox)Find(n); }
  Button Btn(string n) { return (Button)Find(n); }
  static Duration Ms(int ms) { return new Duration(TimeSpan.FromMilliseconds(ms)); }
  static IEasingFunction Out() { return new CubicEase { EasingMode = EasingMode.EaseOut }; }
  void UI(Action a) { if (Window != null) Window.Dispatcher.BeginInvoke(a); }

  static void Rise(FrameworkElement el, int delay, double from) {
    var tt = new TranslateTransform(0, from);
    el.RenderTransform = tt;
    el.Opacity = 0;
    var fade = new DoubleAnimation(0, 1, Ms(460)) { BeginTime = TimeSpan.FromMilliseconds(delay), EasingFunction = Out() };
    var move = new DoubleAnimation(from, 0, Ms(560)) { BeginTime = TimeSpan.FromMilliseconds(delay), EasingFunction = Out() };
    el.BeginAnimation(UIElement.OpacityProperty, fade);
    tt.BeginAnimation(TranslateTransform.YProperty, move);
  }

  void Intro() {
    var root = (FrameworkElement)Find("Root");
    root.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(0, 1, Ms(350)));
    // the ribbons drift slowly, forever
    var bg = (TranslateTransform)Find("BgMove");
    bg.BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(-28, 28, Ms(19000)) { AutoReverse = true, RepeatBehavior = RepeatBehavior.Forever, EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut } });
    bg.BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(-12, 12, Ms(13000)) { AutoReverse = true, RepeatBehavior = RepeatBehavior.Forever, EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut } });
    // accent line sweeps across the top
    ((FrameworkElement)Find("Glow")).BeginAnimation(FrameworkElement.WidthProperty, new DoubleAnimation(0, 760, Ms(1100)) { BeginTime = TimeSpan.FromMilliseconds(150), EasingFunction = Out() });
    Rise((FrameworkElement)Find("Brand"), 80, 10);
    string[] parts = { "Kicker", "Headline", "Blurb", "DataChk", "Actions", "SizeNote" };
    for (int i = 0; i < parts.Length; i++) Rise((FrameworkElement)Find(parts[i]), 160 + i * 70, 16);
  }

  void ShowPage(string name) {
    foreach (var p in Pages) ((FrameworkElement)Find(p)).Visibility = p == name ? Visibility.Visible : Visibility.Collapsed;
    Rise((FrameworkElement)Find(name), 0, 18);
  }

  void Nudge(bool on) {
    ((TranslateTransform)Find("ArrowMove")).BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(on ? 4 : 0, Ms(220)) { EasingFunction = Out() });
  }

  void ToggleOptions() {
    optionsOpen = !optionsOpen;
    var o = (FrameworkElement)Find("Options");
    o.BeginAnimation(FrameworkElement.HeightProperty, new DoubleAnimation(optionsOpen ? 106 : 0, Ms(340)) { EasingFunction = Out() });
    ((RotateTransform)Find("OptTurn")).BeginAnimation(RotateTransform.AngleProperty, new DoubleAnimation(optionsOpen ? 180 : 0, Ms(300)) { EasingFunction = Out() });
  }

  void Browse() {
    using (var d = new System.Windows.Forms.FolderBrowserDialog()) {
      d.Description = "Pick where Hearth goes. A folder called Hearth is made inside it.";
      d.ShowNewFolderButton = true;
      if (d.ShowDialog() != System.Windows.Forms.DialogResult.OK) return;
      string p = d.SelectedPath;
      if (!p.TrimEnd('\\').EndsWith("Hearth", StringComparison.OrdinalIgnoreCase)) p = System.IO.Path.Combine(p, "Hearth");
      Box("DirBox").Text = p;
    }
  }

  // ---------- install ----------
  void Start() {
    if (busy) return;
    if (uninstall) { StartUninstall(); return; }
    string dir = Box("DirBox").Text.Trim().Trim('"');
    if (dir.Length < 4 || !System.IO.Path.IsPathRooted(dir)) { Fail("Pick a full folder path to install to, like C:\\Users\\you\\AppData\\Local\\Programs\\Hearth."); return; }
    DetectInstalled(dir);
    busy = true;
    Btn("CloseBtn").IsEnabled = false;
    target = 0; shown = 0;
    Text("InstKicker").Text = installedVersion != null ? "UPDATING TO " + version : "INSTALLING " + version;
    Text("Stage").Text = "Getting ready";
    Text("Detail").Text = " ";
    ShowPage("PageInstall");
    ((TranslateTransform)Find("ShineMove")).BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(-140, 460, Ms(1500)) { RepeatBehavior = RepeatBehavior.Forever });
    tick.Start();
    bool desktop = ((CheckBox)Find("DesktopChk")).IsChecked == true;
    var t = new Thread(delegate() { if (demo) Demo(); else Work(dir, desktop); });
    t.IsBackground = true;
    t.Start();
  }

  void Stage(double pct, string stage, string detail) {
    UI(delegate {
      if (pct > target) target = pct;
      if (stage != null) Text("Stage").Text = stage;
      if (detail != null) Text("Detail").Text = detail;
    });
  }

  void Demo() {
    for (int i = 0; i <= 100; i++) {
      Thread.Sleep(55);
      Stage(i, i < 8 ? "Unpacking" : i < 96 ? "Copying files" : "Finishing up", Math.Round(i * 6.84) + " of 684 MB");
    }
    Thread.Sleep(500);
    UI(delegate { Done(); });
  }

  void Work(string dir, bool desktop) {
    string tmp = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "ike-desktop-setup-" + Guid.NewGuid().ToString("N").Substring(0, 8));
    try {
      Directory.CreateDirectory(tmp);
      string inner = System.IO.Path.Combine(tmp, "Hearth-Setup-" + version + ".exe");
      if (web) { Stage(1, "Downloading", "Connecting to cdn.nookara.cc"); Download(inner); }
      else {
      Stage(1, "Unpacking", null);
      using (var src = File.OpenRead(self))
      using (var dst = File.Create(inner)) {
        src.Seek(payloadOffset, SeekOrigin.Begin);
        var buf = new byte[1 << 20];
        long left = payloadLength;
        while (left > 0) {
          int n = src.Read(buf, 0, (int)Math.Min(buf.Length, left));
          if (n <= 0) throw new IOException("This installer is cut short. Download it again.");
          dst.Write(buf, 0, n);
          left -= n;
          Stage(1 + 29.0 * (payloadLength - left) / payloadLength, null, null);
        }
      }
      }

      string lnk = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Hearth.lnk");
      bool hadShortcut = File.Exists(lnk);
      long before = DirSize(dir);
      bool cleared = before < unpacked / 3;
      var psi = new ProcessStartInfo(inner, "/S /currentuser /D=" + dir) { UseShellExecute = false, CreateNoWindow = true };
      var p = Process.Start(psi);
      var t0 = DateTime.Now;
      while (!p.WaitForExit(200)) {
        long size = DirSize(dir);
        double secs = (DateTime.Now - t0).TotalSeconds;
        if (!cleared) {
          if (size < before / 2 || secs > 25) cleared = true;
          Stage(30 + Math.Min(4, secs / 3), installedVersion != null ? "Closing and removing " + installedVersion : "Getting ready", " ");
          continue;
        }
        double frac = Math.Min(1, (double)size / unpacked);
        Stage(34 + 62 * frac, frac < 0.985 ? "Copying files" : "Finishing up", (size / 1048576) + " of " + (unpacked / 1048576) + " MB");
      }
      if (p.ExitCode != 0) throw new Exception("The setup stopped (code " + p.ExitCode + "). If Hearth or Ike Desktop is open, close it and try again.");
      if (!File.Exists(System.IO.Path.Combine(dir, "Hearth.exe"))) throw new Exception("The setup finished but Hearth isn't in " + dir + ". Try a folder you can write to.");
      CleanOld();
      if (!desktop && !hadShortcut) { try { File.Delete(lnk); } catch { } }
      Stage(100, "Done", " ");
      installedDir = dir;
      Thread.Sleep(450);
      UI(delegate { Done(); });
    } catch (Exception e) {
      string msg = e.Message;
      UI(delegate { Fail(msg); });
    } finally {
      try { Directory.Delete(tmp, true); } catch { }
    }
  }

  // Shortcuts and an empty folder left by Ike Desktop (the old name), once nothing points at it any more.
  void CleanOld() {
    string oldExe = oldDir == null ? null : System.IO.Path.Combine(oldDir, "Ike Desktop.exe");
    if (oldExe != null && File.Exists(oldExe)) return;
    string[] places = {
      Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
      Environment.GetFolderPath(Environment.SpecialFolder.Programs),
      System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar"),
    };
    foreach (var pl in places) { try { File.Delete(System.IO.Path.Combine(pl, "Ike Desktop.lnk")); } catch { } }
    try { if (oldDir != null && Directory.Exists(oldDir) && DirSize(oldDir) == 0) Directory.Delete(oldDir, true); } catch { }
  }

  static long DirSize(string dir) {
    long total = 0;
    try {
      if (!Directory.Exists(dir)) return 0;
      foreach (var f in Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories)) { try { total += new FileInfo(f).Length; } catch { } }
    } catch { }
    return total;
  }

  void Done() {
    busy = false; tick.Stop();
    if (uninstall) {
      Text("DoneTitle").Text = "Hearth is gone.";
      Text("DoneText").Text = removedData ? "Everything is off this PC now. Thanks for giving it a go." : "Your threads and settings are still on this PC, so they come back if you install it again. Thanks for giving it a go.";
      Btn("OpenBtn").Content = "Close";
      Btn("DoneCloseBtn").Visibility = Visibility.Collapsed;
    }
    Btn("CloseBtn").IsEnabled = true;
    ShowPage("PageDone");
    var sc = (ScaleTransform)Find("DoneScale");
    var pop = new DoubleAnimation(0.6, 1, Ms(520)) { EasingFunction = new BackEase { Amplitude = 0.45, EasingMode = EasingMode.EaseOut } };
    sc.BeginAnimation(ScaleTransform.ScaleXProperty, pop);
    sc.BeginAnimation(ScaleTransform.ScaleYProperty, pop);
    ((System.Windows.Shapes.Path)Find("CheckPath")).BeginAnimation(Shape.StrokeDashOffsetProperty, new DoubleAnimation(9, 0, Ms(520)) { BeginTime = TimeSpan.FromMilliseconds(220), EasingFunction = Out() });
    Rise((FrameworkElement)Find("DoneTitle"), 120, 14);
    Rise((FrameworkElement)Find("DoneText"), 190, 14);
    if (!uninstall && ((CheckBox)Find("LaunchChk")).IsChecked == true && !demo && !auto) {
      var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(1600) };
      t.Tick += delegate { t.Stop(); Launch(); Window.Close(); };
      t.Start();
    }
  }

  void Fail(string msg) {
    busy = false; tick.Stop();
    Btn("CloseBtn").IsEnabled = true;
    Text("ErrText").Text = msg;
    ShowPage("PageError");
  }

  void Launch() {
    if (demo || installedDir == null) return;
    try { Process.Start(new ProcessStartInfo(System.IO.Path.Combine(installedDir, "Hearth.exe")) { UseShellExecute = true, WorkingDirectory = installedDir }); } catch { }
  }

  // ---------- uninstall ----------
  string uninstallDir;

  void UninstallTexts(string dir) {
    uninstallDir = dir;
    string v = null;
    try { v = FileVersionInfo.GetVersionInfo(System.IO.Path.Combine(dir, "Hearth.exe")).ProductVersion; } catch { }
    if (v != null && v.Split('.').Length == 4 && v.EndsWith(".0")) v = v.Substring(0, v.Length - 2);
    Window.Title = "Uninstall Hearth";
    Text("Kicker").Text = "UNINSTALL" + (string.IsNullOrEmpty(v) ? "" : " " + v);
    Text("Headline").Text = "Remove Hearth?";
    Text("Blurb").Text = "This takes Hearth off this PC. Your threads, Overview and settings stay unless you tick the box below, and anything synced to your Nookara account stays there.";
    Text("InstallText").Text = "Uninstall";
    Btn("OptionsBtn").Content = "Keep Hearth";
    ((FrameworkElement)Find("DataChk")).Visibility = Visibility.Visible;
    Text("SizeNote").Text = "Installed in " + dir;
  }

  void StartUninstall() {
    string dir = uninstallDir;
    bool data = ((CheckBox)Find("DataChk")).IsChecked == true;
    busy = true;
    Btn("CloseBtn").IsEnabled = false;
    target = 0; shown = 0;
    Text("InstKicker").Text = "REMOVING HEARTH";
    Text("Stage").Text = "Getting ready";
    Text("Detail").Text = " ";
    ShowPage("PageInstall");
    ((TranslateTransform)Find("ShineMove")).BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(-140, 460, Ms(1500)) { RepeatBehavior = RepeatBehavior.Forever });
    tick.Start();
    var t = new Thread(delegate() { UninstallWork(dir, data); });
    t.IsBackground = true;
    t.Start();
  }

  void UninstallWork(string dir, bool data) {
    try {
      string nsis = System.IO.Path.Combine(dir, "Uninstall Hearth.exe");
      if (!File.Exists(nsis)) throw new Exception("Couldn't find Hearth's uninstaller in " + dir + ". It may already be gone.");
      Stage(2, "Closing Hearth", " ");
      foreach (var p in Process.GetProcessesByName("Hearth")) {
        try { if (p.MainModule.FileName.StartsWith(dir, StringComparison.OrdinalIgnoreCase)) { p.Kill(); p.WaitForExit(5000); } } catch { }
      }
      long before = Math.Max(1, DirSize(dir));
      Process proc;
      Uninstall.RunNsis(dir, "/S /currentuser", false, out proc);
      while (!proc.WaitForExit(150)) {
        long size = DirSize(dir);
        Stage(5 + 85 * (1 - Math.Min(1, (double)size / before)), "Removing files", (size / 1048576) + " MB left");
      }
      try { Thread.Sleep(300); File.Delete(proc.StartInfo.FileName); } catch { }
      if (proc.ExitCode != 0) throw new Exception("The uninstaller stopped (code " + proc.ExitCode + "). If Hearth is open, close it and try again.");
      Stage(92, "Tidying up", " ");
      for (int i = 0; i < 10 && Directory.Exists(dir); i++) { try { Directory.Delete(dir, true); } catch { Thread.Sleep(300); } }
      if (data) {
        Stage(95, "Deleting your threads and settings", " ");
        string roaming = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        foreach (var n in new[] { "Hearth", "Ike Desktop" }) {
          string d = System.IO.Path.Combine(roaming, n);
          for (int i = 0; i < 5 && Directory.Exists(d); i++) { try { Directory.Delete(d, true); } catch { Thread.Sleep(400); } }
        }
        removedData = true;
      }
      Stage(100, "Done", " ");
      Thread.Sleep(450);
      UI(delegate { Done(); });
    } catch (Exception e) {
      string msg = e.Message;
      UI(delegate { Fail(msg); });
    }
  }

  // ---------- test mode: --auto / --shots <dir> ----------
  void Script() {
    var steps = new System.Collections.Generic.List<Tuple<int, Action>>();
    if (shots != null) {
      Directory.CreateDirectory(shots);
      steps.Add(Tuple.Create(1400, (Action)delegate { Shot("1-welcome"); }));
      if (!uninstall) steps.Add(Tuple.Create(1500, (Action)delegate { ToggleOptions(); }));
      if (!uninstall) steps.Add(Tuple.Create(2100, (Action)delegate { Shot("2-options"); ToggleOptions(); }));
    }
    steps.Add(Tuple.Create(shots != null ? 2600 : 900, (Action)delegate { Start(); }));
    int at = 0;
    foreach (var s in steps) {
      var step = s;
      var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(step.Item1) };
      t.Tick += delegate { t.Stop(); step.Item2(); };
      t.Start();
      at = step.Item1;
    }
    // watch for the install page and the end
    bool midShot = false;
    var watch = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(100) };
    var startedAt = DateTime.Now;
    watch.Tick += delegate {
      if (shots != null && !midShot && shown > 40) { midShot = true; Shot("3-installing"); }
      var done = (FrameworkElement)Find("PageDone");
      var err = (FrameworkElement)Find("PageError");
      if (!busy && (done.Visibility == Visibility.Visible || err.Visibility == Visibility.Visible) && (DateTime.Now - startedAt).TotalSeconds > 3) {
        watch.Stop();
        var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(1300) };
        t.Tick += delegate {
          t.Stop();
          if (shots != null) Shot(done.Visibility == Visibility.Visible ? "4-done" : "4-error");
          Console.WriteLine(done.Visibility == Visibility.Visible ? "RESULT done" : "RESULT error: " + Text("ErrText").Text);
          Window.Close();
        };
        t.Start();
      }
    };
    watch.Start();
  }

  void Shot(string name) {
    var root = (FrameworkElement)Find("Root");
    var rtb = new RenderTargetBitmap(1520, 920, 192, 192, PixelFormats.Pbgra32);
    rtb.Render(root);
    var enc = new PngBitmapEncoder();
    enc.Frames.Add(BitmapFrame.Create(rtb));
    using (var f = File.Create(System.IO.Path.Combine(shots, name + ".png"))) enc.Save(f);
  }
}

// The uninstall entry runs this exe from inside the install folder, which is about to be deleted,
// so it copies itself to %TEMP% first and runs from there (and tidies that copy up afterwards).
static class Uninstall {
  static string Self() { return Assembly.GetExecutingAssembly().Location; }

  static string InstallDirOfSelf() {
    string here = System.IO.Path.GetDirectoryName(Self());
    return string.Equals(System.IO.Path.GetFileName(here), "resources", StringComparison.OrdinalIgnoreCase) ? System.IO.Path.GetDirectoryName(here) : here;
  }

  static string Quote(string a) { return a.IndexOf(' ') >= 0 && !a.StartsWith("_?=") ? "\"" + a + "\"" : a; }

  // electron-builder's uninstaller has to run from a copy outside the folder it removes
  // (that's what its own setup does too), with _?= pointing back at the install folder.
  public static int RunNsis(string dir, string argsWithoutDir, bool wait, out Process started) {
    string nsis = System.IO.Path.Combine(dir, "Uninstall Hearth.exe");
    started = null;
    if (!File.Exists(nsis)) return 2;
    string copy = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "hearth-nsis-un-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe");
    File.Copy(nsis, copy, true);
    var p = Process.Start(new ProcessStartInfo(copy, argsWithoutDir + " _?=" + dir) { UseShellExecute = false, CreateNoWindow = true });
    started = p;
    if (!wait) return 0;
    p.WaitForExit();
    int code = p.ExitCode;
    try { File.Delete(copy); } catch { }
    return code;
  }

  public static int Passthrough(string[] args) {
    string dir = null;
    foreach (var a in args) if (a.StartsWith("_?=")) dir = a.Substring(3);
    if (dir == null) dir = InstallDirOfSelf();
    var parts = new System.Collections.Generic.List<string>();
    foreach (var a in args) if (!a.StartsWith("_?=")) parts.Add(Quote(a));
    Process unused;
    return RunNsis(dir, string.Join(" ", parts), true, out unused); // _?= goes last, unquoted
  }

  public static int Relocate(string[] args) {
    string dir = null;
    for (int i = 0; i < args.Length - 1; i++) if (args[i] == "--dir") dir = args[i + 1];
    if (dir == null) dir = InstallDirOfSelf();
    string tmp = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "hearth-uninstall-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe");
    File.Copy(Self(), tmp, true);
    var keep = new System.Collections.Generic.List<string> { "--uninstall", "--relocated", "--dir", "\"" + dir + "\"" };
    for (int i = 0; i < args.Length; i++) {
      if (args[i] == "--offscreen" || args[i] == "--auto") keep.Add(args[i]);
      else if (args[i] == "--shots" && i + 1 < args.Length) { keep.Add("--shots"); keep.Add("\"" + args[++i] + "\""); }
    }
    Process.Start(new ProcessStartInfo(tmp, string.Join(" ", keep)) { UseShellExecute = false, WorkingDirectory = System.IO.Path.GetTempPath() });
    return 0;
  }

  // run from the temp copy: delete it a few seconds after we exit
  public static void ScheduleSelfDelete() {
    string me = Self();
    if (!me.StartsWith(System.IO.Path.GetTempPath(), StringComparison.OrdinalIgnoreCase)) return;
    try { Process.Start(new ProcessStartInfo("cmd.exe", "/c ping 127.0.0.1 -n 4 >nul & del /f /q \"" + me + "\"") { UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden }); } catch { }
  }
}
