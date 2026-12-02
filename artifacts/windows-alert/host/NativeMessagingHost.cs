using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class NativeMessagingHost
{
    private const int MaximumMessageLength = 128 * 1024;
    private static readonly object OutputLock = new object();
    private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        var dispatcher = new Form
        {
            FormBorderStyle = FormBorderStyle.FixedToolWindow,
            Opacity = 0,
            ShowInTaskbar = false,
            StartPosition = FormStartPosition.Manual,
            WindowState = FormWindowState.Minimized
        };
        dispatcher.Shown += delegate
        {
            dispatcher.Hide();
            Task.Run(() => ReadMessages(dispatcher));
        };
        Application.Run(dispatcher);
    }

    private static void ReadMessages(Form dispatcher)
    {
        try
        {
            var input = Console.OpenStandardInput();
            while (true)
            {
                var header = ReadFramePart(input, 4, true);
                if (header == null) break;

                var length = BitConverter.ToInt32(header, 0);
                if (length <= 0 || length > MaximumMessageLength)
                    throw new InvalidDataException("A mensagem nativa excedeu o tamanho permitido.");

                var payload = ReadFramePart(input, length, false);
                var request = Serializer.DeserializeObject(Encoding.UTF8.GetString(payload))
                    as Dictionary<string, object>;
                if (request == null) continue;

                HandleRequest(dispatcher, request);
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
        }
        finally
        {
            if (!dispatcher.IsDisposed && dispatcher.IsHandleCreated)
            {
                dispatcher.BeginInvoke(new MethodInvoker(delegate
                {
                    AlertWindow.CloseCurrent(false);
                    dispatcher.Close();
                }));
            }
        }
    }

    private static byte[] ReadFramePart(Stream input, int length, bool allowEnd)
    {
        var buffer = new byte[length];
        var offset = 0;
        while (offset < length)
        {
            var read = input.Read(buffer, offset, length - offset);
            if (read == 0)
            {
                if (allowEnd && offset == 0) return null;
                throw new EndOfStreamException("A conexão Native Messaging foi encerrada no meio da mensagem.");
            }
            offset += read;
        }
        return buffer;
    }

    private static void HandleRequest(Form dispatcher, Dictionary<string, object> request)
    {
        var requestId = ReadString(request, "requestId", 120);
        var command = ReadString(request, "command", 20);
        if (String.IsNullOrEmpty(requestId))
        {
            SendResponse(new Dictionary<string, object> { { "available", false } });
            return;
        }

        if (command == "probe")
        {
            SendResponse(new Dictionary<string, object>
            {
                { "requestId", requestId },
                { "available", true }
            });
            return;
        }

        if (command == "show")
        {
            var alert = ReadAlert(request);
            if (alert == null)
            {
                SendResponse(new Dictionary<string, object>
                {
                    { "requestId", requestId },
                    { "available", true },
                    { "displayed", false }
                });
                return;
            }

            var displayed = InvokeOnUi(dispatcher, delegate
            {
                AlertWindow.ShowOrUpdate(alert);
                return true;
            });
            SendResponse(new Dictionary<string, object>
            {
                { "requestId", requestId },
                { "available", true },
                { "displayed", displayed }
            });
            return;
        }

        if (command == "hide")
        {
            var alertId = ReadString(request, "alertId", 120);
            if (String.IsNullOrEmpty(alertId))
            {
                SendResponse(new Dictionary<string, object>
                {
                    { "requestId", requestId },
                    { "available", false }
                });
                return;
            }

            InvokeOnUi(dispatcher, delegate
            {
                AlertWindow.Hide(alertId);
                return true;
            });
            SendResponse(new Dictionary<string, object>
            {
                { "requestId", requestId },
                { "available", true },
                { "hidden", true }
            });
            return;
        }

        SendResponse(new Dictionary<string, object>
        {
            { "requestId", requestId },
            { "available", false }
        });
    }

    private static bool InvokeOnUi(Form dispatcher, Func<bool> action)
    {
        using (var completed = new ManualResetEvent(false))
        {
            var result = false;
            Exception failure = null;
            dispatcher.BeginInvoke(new MethodInvoker(delegate
            {
                try
                {
                    result = action();
                }
                catch (Exception error)
                {
                    failure = error;
                    Console.Error.WriteLine(error.Message);
                }
                finally
                {
                    completed.Set();
                }
            }));
            if (!completed.WaitOne(5000))
            {
                Console.Error.WriteLine("Tempo esgotado ao exibir o alerta nativo.");
                return false;
            }
            return failure == null && result;
        }
    }

    private static AlertData ReadAlert(Dictionary<string, object> request)
    {
        var fields = request.ContainsKey("alert")
            ? request["alert"] as Dictionary<string, object>
            : null;
        if (fields == null) return null;

        var idValue = fields.ContainsKey("id") ? fields["id"] : null;
        var alertId = idValue == null ? "" : Convert.ToString(idValue);
        var cart = ReadString(fields, "cart", 120);
        var start = ReadString(fields, "start", 16);
        var end = ReadString(fields, "end", 16);
        var className = ReadString(fields, "className", 120);
        var room = ReadString(fields, "room", 120);
        var teacher = ReadString(fields, "teacher", 120);
        if (
            String.IsNullOrWhiteSpace(alertId) ||
            String.IsNullOrWhiteSpace(cart) ||
            String.IsNullOrWhiteSpace(start) ||
            String.IsNullOrWhiteSpace(end) ||
            String.IsNullOrWhiteSpace(room) ||
            String.IsNullOrWhiteSpace(teacher)
        ) return null;

        return new AlertData
        {
            Id = alertId,
            Cart = cart,
            Start = start,
            End = end,
            ClassName = className,
            Room = room,
            Teacher = teacher,
            IsEarlyReminder = ReadBoolean(fields, "isEarlyReminder"),
            QueueIndex = Math.Max(1, ReadInteger(fields, "queueIndex", 1)),
            QueueCount = Math.Max(1, ReadInteger(fields, "queueCount", 1))
        };
    }

    private static string ReadString(
        Dictionary<string, object> values,
        string key,
        int maximumLength
    )
    {
        if (!values.ContainsKey(key) || values[key] == null) return "";
        var value = Convert.ToString(values[key]);
        if (value == null) return "";
        value = value.Trim();
        return value.Length > maximumLength ? value.Substring(0, maximumLength) : value;
    }

    private static bool ReadBoolean(Dictionary<string, object> values, string key)
    {
        return values.ContainsKey(key) && values[key] is bool && (bool)values[key];
    }

    private static int ReadInteger(
        Dictionary<string, object> values,
        string key,
        int fallback
    )
    {
        if (!values.ContainsKey(key)) return fallback;
        try
        {
            return Convert.ToInt32(values[key]);
        }
        catch
        {
            return fallback;
        }
    }

    internal static void SendResponse(Dictionary<string, object> response)
    {
        SendMessage(response);
    }

    internal static void SendAlertEvent(string action, string alertId)
    {
        SendMessage(new Dictionary<string, object>
        {
            { "type", "event" },
            {
                "event",
                new Dictionary<string, object>
                {
                    { "action", action },
                    { "alertId", alertId }
                }
            }
        });
    }

    private static void SendMessage(Dictionary<string, object> message)
    {
        var bytes = Encoding.UTF8.GetBytes(Serializer.Serialize(message));
        if (bytes.Length > MaximumMessageLength)
            throw new InvalidDataException("A resposta Native Messaging excedeu o tamanho permitido.");

        lock (OutputLock)
        {
            var output = Console.OpenStandardOutput();
            output.Write(BitConverter.GetBytes(bytes.Length), 0, 4);
            output.Write(bytes, 0, bytes.Length);
            output.Flush();
        }
    }
}

internal sealed class AlertData
{
    public string Id;
    public string Cart;
    public string Start;
    public string End;
    public string ClassName;
    public string Room;
    public string Teacher;
    public bool IsEarlyReminder;
    public int QueueIndex;
    public int QueueCount;
}

internal static class AlertWindow
{
    private static AlertForm current;

    internal static void ShowOrUpdate(AlertData alert)
    {
        if (current != null && !current.IsDisposed && current.AlertId == alert.Id)
        {
            current.UpdateAlert(alert);
            current.BringToFront();
            current.Activate();
            WindowAttention.Start();
            return;
        }

        CloseCurrent(false);
        current = new AlertForm(alert);
        current.FormClosed += delegate
        {
            current = null;
        };
        current.Show();
        current.BringToFront();
        current.Activate();
        WindowAttention.Start();
    }

    internal static void Hide(string alertId)
    {
        if (current != null && !current.IsDisposed && current.AlertId == alertId)
        {
            CloseCurrent(false);
            WindowAttention.Stop();
        }
    }

    internal static void CloseCurrent(bool notify)
    {
        if (current == null || current.IsDisposed) return;
        current.CloseAlert(notify);
        current = null;
        WindowAttention.Stop();
    }
}

internal sealed class AlertForm : Form
{
    private readonly Label timeLabel;
    private readonly Label cartLabel;
    private readonly Label classLabel;
    private readonly Label detailsLabel;
    private readonly Label queueLabel;
    private readonly Button previousButton;
    private readonly Button nextButton;
    private readonly Button moveButton;
    private AlertData alert;
    private bool closeSilently;

    internal string AlertId { get { return alert.Id; } }

    internal AlertForm(AlertData data)
    {
        alert = data;
        Text = "Alerta de movimentação · Controle de Carrinhos";
        Width = 560;
        Height = 390;
        MinimumSize = new Size(560, 390);
        MaximumSize = new Size(560, 390);
        FormBorderStyle = FormBorderStyle.None;
        SetRoundedCorners(this, 24);
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        BackColor = Color.FromArgb(239, 246, 255);
        Font = new Font("Segoe UI", 9F, FontStyle.Regular);
        Padding = new Padding(24);

        var closeButton = new Button
        {
            Text = "×",
            Width = 32,
            Height = 32,
            Left = 504,
            Top = 14,
            FlatStyle = FlatStyle.Flat,
            BackColor = Color.FromArgb(239, 246, 255),
            ForeColor = Color.FromArgb(47, 94, 143),
            Font = new Font("Segoe UI", 18F, FontStyle.Regular),
            TabStop = false
        };
        closeButton.FlatAppearance.BorderSize = 0;
        SetRoundedCorners(closeButton, 16);
        closeButton.Click += delegate { RequestAction("acknowledge"); };
        Controls.Add(closeButton);

        var heading = new Label
        {
            Text = "ALERTA DE MOVIMENTAÇÃO",
            Left = 24,
            Top = 20,
            Width = 450,
            Height = 18,
            ForeColor = Color.FromArgb(47, 94, 143),
            Font = new Font("Segoe UI", 9F, FontStyle.Bold)
        };
        Controls.Add(heading);

        timeLabel = new Label
        {
            Left = 24,
            Top = 48,
            Width = 470,
            Height = 44,
            ForeColor = Color.FromArgb(16, 43, 77),
            Font = new Font("Segoe UI", 25F, FontStyle.Bold)
        };
        Controls.Add(timeLabel);

        var card = new Panel
        {
            Left = 24,
            Top = 104,
            Width = 512,
            Height = 164,
            BackColor = Color.White,
            BorderStyle = BorderStyle.None
        };
        SetRoundedCorners(card, 18);
        card.Paint += delegate(object sender, PaintEventArgs eventArgs)
        {
            eventArgs.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var path = CreateRoundedRectanglePath(
                new Rectangle(0, 0, card.Width - 1, card.Height - 1), 18))
            using (var pen = new Pen(Color.FromArgb(226, 232, 240), 1F))
                eventArgs.Graphics.DrawPath(pen, path);
        };
        Controls.Add(card);

        cartLabel = new Label
        {
            Left = 18,
            Top = 14,
            Width = 130,
            Height = 27,
            BackColor = Color.FromArgb(219, 234, 254),
            ForeColor = Color.FromArgb(29, 78, 216),
            TextAlign = ContentAlignment.MiddleCenter,
            Font = new Font("Segoe UI", 9F, FontStyle.Bold)
        };
        SetRoundedCorners(cartLabel, 13);
        card.Controls.Add(cartLabel);

        queueLabel = new Label
        {
            Left = 340,
            Top = 20,
            Width = 150,
            Height = 20,
            ForeColor = Color.FromArgb(47, 94, 143),
            TextAlign = ContentAlignment.MiddleRight,
            Font = new Font("Segoe UI", 8F, FontStyle.Bold)
        };
        card.Controls.Add(queueLabel);

        classLabel = new Label
        {
            Left = 18,
            Top = 56,
            Width = 470,
            Height = 26,
            ForeColor = Color.FromArgb(30, 41, 59),
            Font = new Font("Segoe UI", 13F, FontStyle.Bold)
        };
        card.Controls.Add(classLabel);

        detailsLabel = new Label
        {
            Left = 18,
            Top = 90,
            Width = 470,
            Height = 42,
            ForeColor = Color.FromArgb(71, 85, 105),
            Font = new Font("Segoe UI", 10F, FontStyle.Regular)
        };
        card.Controls.Add(detailsLabel);

        previousButton = CreateButton("‹", 24, 294, 44);
        previousButton.Click += delegate { RequestAction("previous"); };
        Controls.Add(previousButton);

        nextButton = CreateButton("›", 76, 294, 44);
        nextButton.Click += delegate { RequestAction("next"); };
        Controls.Add(nextButton);

        var acknowledgeButton = CreateButton("OK", 198, 294, 116);
        acknowledgeButton.Click += delegate { RequestAction("acknowledge"); };
        Controls.Add(acknowledgeButton);

        moveButton = CreateButton("Movimentar", 326, 294, 210);
        moveButton.BackColor = Color.FromArgb(37, 99, 235);
        moveButton.ForeColor = Color.White;
        moveButton.Click += delegate { RequestAction("move"); };
        Controls.Add(moveButton);

        UpdateAlert(data);
        FormClosing += delegate
        {
            if (!closeSilently) NativeMessagingHost.SendAlertEvent("acknowledge", alert.Id);
        };
        PlaceOnPwaScreen();
    }

    internal void UpdateAlert(AlertData data)
    {
        alert = data;
        timeLabel.Text = data.Start + "–" + data.End;
        cartLabel.Text = data.Cart;
        classLabel.Text = data.ClassName;
        detailsLabel.Text = data.Room + " · " + data.Teacher +
            (data.IsEarlyReminder
                ? Environment.NewLine + "Para mover antes, acesse a Área do TI."
                : "");
        queueLabel.Text = data.QueueCount > 1
            ? data.QueueIndex + " de " + data.QueueCount
            : " ";
        previousButton.Visible = data.QueueCount > 1;
        nextButton.Visible = data.QueueCount > 1;
        moveButton.Visible = !data.IsEarlyReminder;
        Text = "Alerta de movimentação · Controle de Carrinhos";
    }

    internal void CloseAlert(bool notify)
    {
        closeSilently = !notify;
        if (!IsDisposed) Close();
    }

    private void RequestAction(string action)
    {
        if (action == "move" && alert.IsEarlyReminder) return;
        if (action == "next" || action == "previous")
        {
            NativeMessagingHost.SendAlertEvent(action, alert.Id);
            return;
        }
        NativeMessagingHost.SendAlertEvent(action, alert.Id);
        CloseAlert(false);
    }

    private static Button CreateButton(string text, int left, int top, int width)
    {
        var button = new Button
        {
            Text = text,
            Left = left,
            Top = top,
            Width = width,
            Height = 46,
            FlatStyle = FlatStyle.Flat,
            BackColor = Color.White,
            ForeColor = Color.FromArgb(29, 78, 216),
            Font = new Font("Segoe UI", 10F, FontStyle.Bold)
        };
        button.FlatAppearance.BorderColor = Color.FromArgb(147, 197, 253);
        button.FlatAppearance.BorderSize = 1;
        SetRoundedCorners(button, 12);
        return button;
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
            parameters.ClassStyle |= 0x00020000;
            return parameters;
        }
    }

    private static void SetRoundedCorners(Control control, int radius)
    {
        using (var path = CreateRoundedRectanglePath(
            new Rectangle(0, 0, control.Width, control.Height), radius))
            control.Region = new Region(path);
    }

    private static GraphicsPath CreateRoundedRectanglePath(
        Rectangle bounds,
        int radius)
    {
        var path = new GraphicsPath();
        var diameter = Math.Min(radius * 2, Math.Min(bounds.Width, bounds.Height));
        var arc = new Rectangle(bounds.Left, bounds.Top, diameter, diameter);
        path.AddArc(arc, 180, 90);
        arc.X = bounds.Right - diameter;
        path.AddArc(arc, 270, 90);
        arc.Y = bounds.Bottom - diameter;
        path.AddArc(arc, 0, 90);
        arc.X = bounds.Left;
        path.AddArc(arc, 90, 90);
        path.CloseFigure();
        return path;
    }

    private void PlaceOnPwaScreen()
    {
        var target = WindowAttention.FindAppWindow();
        var screen = target == IntPtr.Zero
            ? Screen.PrimaryScreen
            : Screen.FromHandle(target);
        var area = screen.WorkingArea;
        Left = area.Left + (area.Width - Width) / 2;
        Top = area.Top + (area.Height - Height) / 2;
    }
}

internal static class WindowAttention
{
    private const uint FlashStop = 0;
    private const uint FlashCaption = 1;
    private const uint FlashTray = 2;
    private const uint FlashAll = FlashCaption | FlashTray;
    private const uint FlashTimerNoForeground = 12;

    [StructLayout(LayoutKind.Sequential)]
    private struct FlashInfo
    {
        public uint Size;
        public IntPtr Window;
        public uint Flags;
        public uint Count;
        public uint Timeout;
    }

    private delegate bool EnumWindowsCallback(IntPtr window, IntPtr parameter);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsCallback callback, IntPtr parameter);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, StringBuilder text, int maximumLength);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

    [DllImport("user32.dll")]
    private static extern bool FlashWindowEx(ref FlashInfo info);

    internal static IntPtr FindAppWindow()
    {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate(IntPtr window, IntPtr unused)
        {
            if (!IsWindowVisible(window)) return true;
            var title = new StringBuilder(512);
            GetWindowText(window, title, title.Capacity);
            var text = title.ToString();
            if (
                text.IndexOf("Controle de Carrinhos", StringComparison.OrdinalIgnoreCase) < 0 &&
                text.IndexOf("Carrinhos Chromebook", StringComparison.OrdinalIgnoreCase) < 0
            ) return true;

            uint processId;
            GetWindowThreadProcessId(window, out processId);
            try
            {
                var processName = Process.GetProcessById((int)processId).ProcessName;
                if (
                    processName.IndexOf("chrome", StringComparison.OrdinalIgnoreCase) < 0 &&
                    processName.IndexOf("msedge", StringComparison.OrdinalIgnoreCase) < 0
                ) return true;
            }
            catch
            {
                return true;
            }

            found = window;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    internal static void Start()
    {
        var window = FindAppWindow();
        if (window == IntPtr.Zero) return;
        var info = new FlashInfo
        {
            Size = (uint)Marshal.SizeOf(typeof(FlashInfo)),
            Window = window,
            Flags = FlashAll | FlashTimerNoForeground,
            Count = 0,
            Timeout = 0
        };
        FlashWindowEx(ref info);
    }

    internal static void Stop()
    {
        var window = FindAppWindow();
        if (window == IntPtr.Zero) return;
        var info = new FlashInfo
        {
            Size = (uint)Marshal.SizeOf(typeof(FlashInfo)),
            Window = window,
            Flags = FlashStop,
            Count = 0,
            Timeout = 0
        };
        FlashWindowEx(ref info);
    }
}
