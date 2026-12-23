using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using MovePass.Terminal;

namespace MovePass.Kiosk;

public partial class MainWindow
{
    private void Login(bool service, bool kiosk = false)
    {
        visit ??= new Visit(TimeProvider.System);
        Screen("");
        Body.MaxWidth = 860;
        var pad = new MemberPad(kiosk);
        var context = (TextBlock)Body.Children[0];
        context.FontSize = 21;
        context.Foreground = (Brush)FindResource("Accent");
        AutomationProperties.SetHeadingLevel(context, AutomationHeadingLevel.None);
        var prompt = Line("", 36, true);
        AutomationProperties.SetHeadingLevel(prompt, AutomationHeadingLevel.Level1);
        var entry = new DockPanel { Margin = new Thickness(0, 12, 0, 8) };
        var clear = PadKey("×", "전체 지우기");
        clear.Width = 62;
        DockPanel.SetDock(clear, Dock.Right);
        entry.Children.Add(clear);
        var display = new TextBlock
        {
            FontWeight = FontWeights.Bold, FontSize = 37, VerticalAlignment = VerticalAlignment.Center,
            TextAlignment = TextAlignment.Center, Margin = new Thickness(62, 0, 0, 0)
        };
        entry.Children.Add(display);
        Body.Children.Add(entry);
        Body.Children.Add(new Border
        {
            Height = 3, Background = (Brush)FindResource("Accent"), Margin = new Thickness(0, 0, 0, 25)
        });
        var keys = new StackPanel();
        Body.Children.Add(keys);
        var nav = new Grid { Margin = new Thickness(0, 18, 0, 0) };
        nav.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        nav.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(3, GridUnitType.Star) });
        Body.Children.Add(nav);
        var previous = ChoiceButton("이전", container: nav);
        var next = ChoiceButton("다음", true, container: nav);
        BindPress(clear, () => Press("지우기"));
        BindPress(previous, () =>
        {
            if (pad.Secret) { pad.Back(); Draw(); }
            else if (kiosk) Connect();
            else if (service) Intake(intakeEntry);
            else ShowMenu();
        });
        previous.Margin = new Thickness(0, 10, 12, 0);
        BindPress(next, () =>
        {
            if (!pad.Secret) { pad.Advance(); Draw(); return; }
            pad.Consume((id, password) =>
            {
                Draw();
                if (kiosk) _ = LinkDevice(ct => DeviceClient.LoginKioskAsync(http, id, password, ct), true);
                else _ = Run(async ct => await Result(await station!.LoginAsync(id, password, service, ct), service, false, ct),service ? LoadingLayout.List : LoadingLayout.Result);
            });
        });
        Grid.SetColumn(next, 1);
        next.MinHeight = 84;
        if (!kiosk && services?.Qr == true) Choice("QR 코드로 확인", () => Qr(service));
        cleanups.Add(() => { pad.Reset(); display.Text = ""; });
        Draw();

        void Press(string key)
        {
            var before = (pad.Mode, pad.Shifted);
            pad.Press(key);
            if (before != (pad.Mode, pad.Shifted)) DrawKeys();
            Refresh();
        }
        void Refresh()
        {
            var field = T(pad.Secret ? "비밀번호" : "아이디");
            var value = pad.Display;
            int visible = Math.Max(8, (int)((Math.Min(ActualWidth - 48, Body.MaxWidth) - 140) / 27));
            var placeholder = kiosk && !pad.Secret ? "예) youth.lobby" : field;
            display.Text = value.Length == 0 ? placeholder : value.Length <= visible ? value : "…" + value[^visible..];
            AutomationProperties.SetName(display, pad.Secret || value.Length == 0 ? field : value);
            display.Foreground = (Brush)FindResource(value.Length == 0 ? "Secondary" : "Ink");
            next.IsEnabled = pad.Ready;
        }
        void Draw()
        {
            context.Text = T(kiosk ? "키오스크 로그인" : service ? intakeEntry ?? "현장 접수" : "출석 체크") + (pad.Secret ? "   2 / 2" : "   1 / 2");
            prompt.Text = T(pad.Secret ? "비밀번호를 입력해 주세요" : kiosk ? "키오스크 아이디를 입력해 주세요" : "아이디를 입력해 주세요");
            instruction = pad.Secret ? "비밀번호를 입력한 뒤 로그인 버튼을 누르세요." : "화면의 키보드로 아이디를 입력한 뒤 다음을 누르세요.";
            string label = T(!pad.Secret ? "다음" : kiosk ? "키오스크 연결" : service ? "로그인하고 계속" : "로그인하고 출석");
            ((TextBlock)((StackPanel)next.Content).Children[0]).Text = label;
            AutomationProperties.SetName(next, label);
            DrawKeys();
            Refresh();
            Scroller.ScrollToTop();
        }
        void DrawKeys() => DrawPad(keys, pad, Press, false);
    }

    private void DrawPad(StackPanel keys, MemberPad pad, Action<string> press, bool docked)
    {
        keys.Children.Clear();
        bool numeric = pad.Mode == MemberPad.Layout.Digits;
        foreach (var line in pad.Rows())
        {
            var row = new Grid();
            if (line.Length == 9 && line[0] != "⇧") row.Margin = new Thickness(32, 0, 32, 0);
            foreach (var key in line)
            {
                string name = key switch { "↵" => "줄바꿈", "⌫" => "한 글자 지우기", "⇧" => "시프트", _ => key };
                var button = PadKey(key, name, () => press(key));
                button.MinHeight = docked ? (ActualHeight < 800 ? 46 : 58) : numeric ? 89 : 70;
                if (numeric && key.Length == 1) button.FontSize = 34;
                if (key == "⇧" && pad.Shifted)
                {
                    button.Background = (Brush)FindResource("Accent");
                    button.Foreground = (Brush)FindResource("OnAccent");
                }
                double weight = key == "공백" ? 2.4 : line.Length == 9 && key is "⇧" or "⌫" ? 1.5 : 1;
                Grid.SetColumn(button, row.ColumnDefinitions.Count);
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(weight, GridUnitType.Star) });
                row.Children.Add(button);
            }
            keys.Children.Add(row);
        }
    }

    private Button PadKey(string key, string label, Action? press = null)
    {
        bool mode = key.Length > 1 || key is "⇧" or "⌫";
        var button = new Button
        {
            Content = new TextBlock { Text = T(key), TextAlignment = TextAlignment.Center },
            Padding = new Thickness(0), Margin = new Thickness(4), FontSize = mode ? 21 : 26,
            BorderThickness = new Thickness(0), MinHeight = 56,
            Background = new SolidColorBrush(mode ? Color.FromRgb(230, 234, 238) : Color.FromRgb(242, 244, 246))
        };
        AutomationProperties.SetName(button, T(label));
        if (press != null) BindPress(button, press);
        return button;
    }
}
