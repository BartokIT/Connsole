// Simulatore del client Citrix per provare Connsole senza un server.
// Lo stesso programma fa da avviatore (wfcrun32.exe) e da sessione (wfica32.exe e
// Citrix.DesktopViewer.App.exe), in base al nome con cui è copiato.
//
// Chiavi facoltative nel file .ica: SimMode = desktop (predefinito), app, fail, stubborn, viewer
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

static class CitrixSim
{
    static readonly string Name = Path.GetFileNameWithoutExtension(Application.ExecutablePath).ToLowerInvariant();

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length == 0) { MessageBox.Show("Uso: " + Name + " file.ica", "Simulatore Citrix"); return 1; }
        // Come il client vero: l'avviatore passa il lavoro a un altro processo e si chiude
        if (Name == "wfcrun32") { Start("wfica32", args[0]); return 0; }
        var ica = Read(args[0]);
        var mode = Get(ica, "simmode", "desktop").ToLowerInvariant();
        Application.EnableVisualStyles();
        using (var progress = new Progress(Get(ica, "address", "?"))) { progress.ShowDialog(); }
        if (mode == "fail") return 2;
        if (mode == "viewer" && Name == "wfica32")
        {
            // Il motore resta attivo senza finestra mentre il visualizzatore mostra il desktop
            using (var viewer = Start("Citrix.DesktopViewer.App", args[0])) { viewer.WaitForExit(); }
            return 0;
        }
        Application.Run(new Session(ica, mode));
        return 0;
    }

    static Process Start(string program, string file)
    {
        var path = Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), program + ".exe");
        return Process.Start(new ProcessStartInfo(path, "\"" + Path.GetFullPath(file) + "\"") { UseShellExecute = false });
    }

    static Dictionary<string, string> Read(string file)
    {
        var values = new Dictionary<string, string>();
        string section = "", app = "";
        foreach (var raw in File.ReadAllLines(file))
        {
            var line = raw.Trim();
            if (line.StartsWith("[") && line.EndsWith("]")) { section = line.Substring(1, line.Length - 2); continue; }
            var at = line.IndexOf('=');
            if (at < 0) continue;
            if (section.Equals("ApplicationServers", StringComparison.OrdinalIgnoreCase)) app = line.Substring(0, at).Trim();
            // Il client vero legge le chiavi della sessione solo dalla sezione dell'applicazione
            else if (section.Equals(app, StringComparison.OrdinalIgnoreCase)) values[line.Substring(0, at).Trim().ToLowerInvariant()] = line.Substring(at + 1).Trim();
        }
        return values;
    }

    public static string Get(Dictionary<string, string> ica, string key, string fallback)
    {
        string value;
        return ica.TryGetValue(key, out value) && value != "" ? value : fallback;
    }
}

class Progress : Form
{
    public Progress(string address)
    {
        Text = "Connessione in corso";
        ClientSize = new Size(280, 60);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        StartPosition = FormStartPosition.CenterScreen;
        Controls.Add(new Label { Text = "Connessione a " + address + "...", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter });
        var timer = new Timer { Interval = 2500 };
        timer.Tick += delegate { timer.Stop(); Close(); };
        timer.Start();
    }
}

class Session : Form
{
    readonly string info;
    readonly bool stubborn;
    string typed = "";
    Point click = new Point(-1, -1);

    public Session(Dictionary<string, string> ica, string mode)
    {
        stubborn = mode == "stubborn";
        int width = int.Parse(CitrixSim.Get(ica, "desiredhres", "1024"));
        int height = int.Parse(CitrixSim.Get(ica, "desiredvres", "768"));
        info = "Risoluzione richiesta: " + width + "x" + height + "   TWIMode: " + CitrixSim.Get(ica, "twimode", "(assente)") + "   Processo: " + Process.GetCurrentProcess().ProcessName;
        Text = CitrixSim.Get(ica, "title", "Desktop") + " - Simulatore Citrix";
        ClientSize = new Size(width, height);
        BackColor = Color.FromArgb(0, 78, 140);
        DoubleBuffered = true;
        KeyPreview = true;
        Resize += delegate { Invalidate(); };
        KeyPress += (s, e) => { typed = e.KeyChar == '\b' ? "" : typed + e.KeyChar; Report(); };
        MouseDown += (s, e) => { click = e.Location; Focus(); Report(); };
        FormClosing += (s, e) => { if (stubborn) e.Cancel = true; };
    }

    void Report()
    {
        Invalidate();
        // Per i controlli automatici: ultimo stato ricevuto
        File.WriteAllText(Path.Combine(Path.GetDirectoryName(Application.ExecutablePath), "stato.txt"), "testo=" + typed + " clic=" + click.X + "," + click.Y + " dimensioni=" + ClientSize.Width + "x" + ClientSize.Height);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        using (var pen = new Pen(Color.Orange, 4)) e.Graphics.DrawRectangle(pen, 2, 2, ClientSize.Width - 5, ClientSize.Height - 5);
        using (var big = new Font("Segoe UI", 20))
        using (var small = new Font("Segoe UI", 11))
        {
            e.Graphics.DrawString("Desktop Citrix simulato", big, Brushes.White, 30, 30);
            e.Graphics.DrawString(info + "\nDimensioni attuali: " + ClientSize.Width + "x" + ClientSize.Height + "\nTesto digitato: " + typed + "\nUltimo clic: " + (click.X < 0 ? "-" : click.X + ", " + click.Y) + "\n\nIl bordo arancione deve essere visibile su tutti i lati.", small, Brushes.White, 32, 80);
        }
    }
}
