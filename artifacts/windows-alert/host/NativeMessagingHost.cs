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
        int numericAlertId;
        var isPreview =
            Int32.TryParse(alertId, out numericAlertId) && numericAlertId < 0;
        var cart = ReadString(fields, "cart", 120);
        var start = ReadString(fields, "start", 16);
        var end = ReadString(fields, "end", 16);
        var className = ReadString(fields, "className", 120);
        var room = ReadString(fields, "room", 120);
        var teacher = ReadString(fields, "teacher", 120);
        var actor = ReadString(fields, "actor", 120);
        var previousRoom = ReadString(fields, "previousRoom", 120);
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
            Actor = String.IsNullOrWhiteSpace(actor) ? "TI" : actor,
            PreviousRoom = previousRoom,
            IsPreview = isPreview,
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
    public string Actor;
    public string PreviousRoom;
    public bool IsPreview;
    public bool IsEarlyReminder;
    public int QueueIndex;
    public int QueueCount;
}

internal static class AlertWindow
{
    private static AlertForm current;
    private static AlertBackdrop backdrop;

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
        backdrop = new AlertBackdrop();
        backdrop.Show();
        current = new AlertForm(alert);
        current.FormClosed += delegate
        {
            current = null;
            CloseBackdrop();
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
        if (current == null || current.IsDisposed)
        {
            CloseBackdrop();
            return;
        }
        current.CloseAlert(notify);
        current = null;
        WindowAttention.Stop();
        CloseBackdrop();
    }

    private static void CloseBackdrop()
    {
        var activeBackdrop = backdrop;
        backdrop = null;
        if (activeBackdrop != null && !activeBackdrop.IsDisposed)
            activeBackdrop.Close();
    }
}

internal sealed class AlertBackdrop : Form
{
    internal AlertBackdrop()
    {
        Bounds = WindowAttention.GetAppWindowBounds();
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        TopMost = true;
        BackColor = Color.FromArgb(15, 23, 42);
        Opacity = 0.62;
    }

    protected override bool ShowWithoutActivation
    {
        get { return true; }
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
            parameters.ExStyle |= 0x08000000 | 0x00000080;
            return parameters;
        }
    }
}

internal sealed class AlertForm : Form
{
    private readonly Label clockLabel;
    private readonly Label titleLabel;
    private readonly Label descriptionLabel;
    private readonly Label timeLabel;
    private readonly Label cartLabel;
    private readonly Label classLabel;
    private readonly Label detailsLabel;
    private readonly Label supportLabel;
    private readonly Label previousRoomLabel;
    private readonly Label queueLabel;
    private readonly Button previousButton;
    private readonly Button nextButton;
    private readonly Button acknowledgeButton;
    private readonly Button moveButton;
    private readonly System.Windows.Forms.Timer clockTimer;
    private AlertData alert;
    private bool closeSilently;

    internal string AlertId { get { return alert.Id; } }

    internal AlertForm(AlertData data)
    {
        alert = data;
        Text = "Alerta de movimentação · Controle de Carrinhos";
        Width = 456;
        Height = 350;
        MinimumSize = new Size(456, 350);
        MaximumSize = new Size(456, 350);
        FormBorderStyle = FormBorderStyle.None;
        SetRoundedCorners(this, 28);
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        BackColor = Color.FromArgb(234, 243, 255);
        Font = new Font("Segoe UI", 9F, FontStyle.Regular);
        DoubleBuffered = true;

        clockLabel = CreateLabel(
            DateTime.Now.ToString("HH:mm:ss"),
            28, 20, 520, 46, 26F, FontStyle.Bold,
            Color.FromArgb(15, 35, 64), ContentAlignment.MiddleCenter);
        Controls.Add(clockLabel);

        titleLabel = CreateLabel(
            "Alarme de movimentação",
            28, 72, 520, 32, 18F, FontStyle.Bold,
            Color.FromArgb(15, 35, 64), ContentAlignment.MiddleCenter);
        Controls.Add(titleLabel);

        descriptionLabel = CreateLabel(
            "",
            28, 108, 520, 20, 9.5F, FontStyle.Regular,
            Color.FromArgb(71, 85, 105), ContentAlignment.MiddleCenter);
        Controls.Add(descriptionLabel);

        var card = new Panel
        {
            Left = 20,
            Top = 154,
            Width = 416,
            Height = 156,
            BackColor = Color.White,
            BorderStyle = BorderStyle.None
        };
        SetRoundedCorners(card, 22);
        card.Paint += delegate(object sender, PaintEventArgs eventArgs)
        {
            eventArgs.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var path = CreateRoundedRectanglePath(
                new Rectangle(0, 0, card.Width - 1, card.Height - 1), 22))
            using (var pen = new Pen(Color.FromArgb(191, 214, 246), 1F))
                eventArgs.Graphics.DrawPath(pen, path);
        };
        Controls.Add(card);

        var eyebrow = CreateLabel(
            "AGENDAMENTO",
            16, 10, 250, 18, 7.5F, FontStyle.Bold,
            Color.FromArgb(47, 94, 143), ContentAlignment.MiddleLeft);
        card.Controls.Add(eyebrow);

        queueLabel = CreateLabel(
            "",
            258, 10, 246, 18, 8F, FontStyle.Bold,
            Color.FromArgb(47, 94, 143), ContentAlignment.MiddleRight);
        card.Controls.Add(queueLabel);

        timeLabel = new Label
        {
            Left = 16,
            Top = 34,
            Width = 148,
            Height = 29,
            ForeColor = Color.FromArgb(16, 43, 77),
            BackColor = Color.Transparent,
            Font = new Font("Segoe UI", 15F, FontStyle.Bold),
            TextAlign = ContentAlignment.MiddleLeft,
            AutoEllipsis = true
        };
        card.Controls.Add(timeLabel);

        var cartBadge = new Panel
        {
            Left = 146,
            Top = 38,
            Width = 86,
            Height = 23,
            BackColor = Color.White
        };
        SetRoundedCorners(cartBadge, 12);
        cartBadge.Paint += delegate(object sender, PaintEventArgs eventArgs)
        {
            eventArgs.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (var path = CreateRoundedRectanglePath(
                new Rectangle(0, 0, cartBadge.Width - 1, cartBadge.Height - 1), 12))
            using (var brush = new LinearGradientBrush(
                cartBadge.ClientRectangle,
                Color.FromArgb(239, 246, 255),
                Color.FromArgb(191, 219, 254),
                135F))
            using (var pen = new Pen(Color.FromArgb(147, 197, 253), 1F))
            {
                eventArgs.Graphics.FillPath(brush, path);
                eventArgs.Graphics.DrawPath(pen, path);
            }
        };
        cartLabel = CreateLabel(
            "",
            0, 0, 86, 23, 7.5F, FontStyle.Bold,
            Color.FromArgb(29, 78, 216), ContentAlignment.MiddleCenter);
        cartBadge.Controls.Add(cartLabel);
        card.Controls.Add(cartBadge);

        classLabel = CreateLabel(
            "",
            16, 65, 384, 24, 11.5F, FontStyle.Bold,
            Color.FromArgb(30, 41, 59), ContentAlignment.MiddleLeft);
        card.Controls.Add(classLabel);

        detailsLabel = CreateLabel(
            "",
            16, 88, 384, 22, 9.5F, FontStyle.Regular,
            Color.FromArgb(71, 85, 105), ContentAlignment.MiddleLeft);
        card.Controls.Add(detailsLabel);

        supportLabel = CreateLabel(
            "",
            16, 111, 384, 34, 8F, FontStyle.Regular,
            Color.FromArgb(100, 116, 139), ContentAlignment.TopLeft);
        card.Controls.Add(supportLabel);

        previousRoomLabel = CreateLabel(
            "",
            16, 130, 384, 20, 7.5F, FontStyle.Bold,
            Color.FromArgb(35, 75, 121), ContentAlignment.MiddleLeft);
        previousRoomLabel.AutoSize = false;
        previousRoomLabel.BackColor = Color.FromArgb(243, 248, 255);
        previousRoomLabel.Padding = new Padding(8, 0, 8, 0);
        card.Controls.Add(previousRoomLabel);

        previousButton = CreateButton("‹", 20, 306, 44, false);
        previousButton.Click += delegate { RequestAction("previous"); };
        Controls.Add(previousButton);

        nextButton = CreateButton("›", 72, 306, 44, false);
        nextButton.Click += delegate { RequestAction("next"); };
        Controls.Add(nextButton);

        acknowledgeButton = CreateButton("OK", 20, 306, 202, false);
        acknowledgeButton.Click += delegate { RequestAction("acknowledge"); };
        Controls.Add(acknowledgeButton);

        moveButton = CreateButton("Movimentar", 230, 306, 206, true);
        moveButton.Click += delegate { RequestAction("move"); };
        Controls.Add(moveButton);

        clockTimer = new System.Windows.Forms.Timer { Interval = 1000 };
        clockTimer.Tick += delegate
        {
            clockLabel.Text = DateTime.Now.ToString("HH:mm:ss");
        };
        clockTimer.Start();
        FormClosed += delegate
        {
            clockTimer.Stop();
            clockTimer.Dispose();
        };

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
        clockLabel.Text = DateTime.Now.ToString("HH:mm:ss");
        descriptionLabel.Text = data.IsPreview
            ? "Prévia de tela. Nenhuma movimentação será registrada."
            : data.IsEarlyReminder
                ? "Uma movimentação está próxima do horário."
                : "Há um carrinho aguardando para ser levado à sala.";
        timeLabel.Text = data.Start + "–" + data.End;
        cartLabel.Text = data.Cart.ToUpperInvariant();
        classLabel.Text = data.ClassName;
        detailsLabel.Text = data.Room + " · " + data.Teacher;
        supportLabel.Text = data.IsEarlyReminder
            ? "A movimentação estará disponível no horário previsto.\r\n" +
                "Para mover antes, acesse a Área do TI."
            : "Movimentar como " + data.Actor;
        previousRoomLabel.Text = String.IsNullOrWhiteSpace(data.PreviousRoom)
            ? ""
            : "Último uso do carrinho: " + data.PreviousRoom;
        previousRoomLabel.Visible = !String.IsNullOrWhiteSpace(data.PreviousRoom);
        queueLabel.Text = data.QueueCount > 1
            ? "Movimentação " + data.QueueIndex + " de " + data.QueueCount
            : " ";
        queueLabel.Visible = data.QueueCount > 1 && !data.IsEarlyReminder;
        LayoutActions();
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

    private void LayoutActions()
    {
        if (alert.IsEarlyReminder)
        {
            previousButton.Visible = false;
            nextButton.Visible = false;
            moveButton.Visible = false;
            acknowledgeButton.Left = (Width - 190) / 2;
            acknowledgeButton.Width = 190;
            return;
        }

        moveButton.Visible = true;
        if (alert.QueueCount > 1)
        {
            previousButton.Visible = true;
            nextButton.Visible = true;
            previousButton.Left = 20;
            nextButton.Left = 72;
            acknowledgeButton.Left = 124;
            acknowledgeButton.Width = 150;
            moveButton.Left = 282;
            moveButton.Width = 154;
        }
        else
        {
            previousButton.Visible = false;
            nextButton.Visible = false;
            acknowledgeButton.Left = 20;
            acknowledgeButton.Width = 202;
            moveButton.Left = 230;
            moveButton.Width = 206;
        }
    }

    private static Button CreateButton(
        string text,
        int left,
        int top,
        int width,
        bool primary)
    {
        var button = new Button
        {
            Text = text,
            Left = left,
            Top = top,
            Width = width,
            Height = 44,
            FlatStyle = FlatStyle.Flat,
            BackColor = primary
                ? Color.FromArgb(49, 105, 197)
                : Color.White,
            ForeColor = primary
                ? Color.White
                : Color.FromArgb(15, 35, 64),
            Font = new Font("Segoe UI", 9.5F, FontStyle.Bold),
            Cursor = Cursors.Hand
        };
        button.FlatAppearance.BorderColor = Color.FromArgb(203, 213, 225);
        button.FlatAppearance.BorderSize = primary ? 0 : 1;
        button.FlatAppearance.MouseOverBackColor = primary
            ? Color.FromArgb(43, 93, 176)
            : Color.FromArgb(241, 247, 255);
        SetRoundedCorners(button, 12);
        return button;
    }

    private static Label CreateLabel(
        string text,
        int left,
        int top,
        int width,
        int height,
        float size,
        FontStyle style,
        Color color,
        ContentAlignment alignment)
    {
        return new Label
        {
            Text = text,
            Left = left,
            Top = top,
            Width = width,
            Height = height,
            ForeColor = color,
            BackColor = Color.Transparent,
            Font = new Font("Segoe UI", size, style),
            TextAlign = alignment,
            AutoEllipsis = true
        };
    }

    protected override void OnPaintBackground(PaintEventArgs eventArgs)
    {
        if (ClientRectangle.Width <= 0 || ClientRectangle.Height <= 0) return;
        using (var brush = new LinearGradientBrush(
            ClientRectangle,
            Color.FromArgb(234, 243, 255),
            Color.White,
            135F))
        {
            var blend = new ColorBlend
            {
                Colors = new[]
                {
                    Color.FromArgb(234, 243, 255),
                    Color.FromArgb(223, 238, 255),
                    Color.White
                },
                Positions = new[] { 0F, 0.28F, 1F }
            };
            brush.InterpolationColors = blend;
            eventArgs.Graphics.FillRectangle(brush, ClientRectangle);
        }
    }

    protected override void OnPaint(PaintEventArgs eventArgs)
    {
        base.OnPaint(eventArgs);
        eventArgs.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        using (var path = CreateRoundedRectanglePath(
            new Rectangle(0, 0, Width - 1, Height - 1), 28))
        using (var pen = new Pen(Color.FromArgb(215, 228, 246), 1F))
            eventArgs.Graphics.DrawPath(pen, path);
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
        var area = WindowAttention.GetAppWindowBounds();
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

    [StructLayout(LayoutKind.Sequential)]
    private struct WindowBounds
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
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

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool GetWindowRect(IntPtr window, out WindowBounds bounds);

    internal static Rectangle GetAppWindowBounds()
    {
        var window = FindAppWindow();
        WindowBounds bounds;
        if (window != IntPtr.Zero && GetWindowRect(window, out bounds))
        {
            var appBounds = Rectangle.FromLTRB(
                bounds.Left,
                bounds.Top,
                bounds.Right,
                bounds.Bottom);
            if (appBounds.Width >= 576 && appBounds.Height >= 400)
                return appBounds;
        }

        var primaryScreen = Screen.PrimaryScreen;
        return primaryScreen == null
            ? new Rectangle(0, 0, 576, 400)
            : primaryScreen.WorkingArea;
    }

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
