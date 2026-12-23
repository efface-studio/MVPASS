using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using MovePass.Terminal;

namespace MovePass.Kiosk;

public partial class MainWindow
{
    private sealed class FieldButton(string kind, string title) : Button
    {
        private string value = "";
        public string Kind => kind;
        public string Title => title;
        public string Text
        {
            get => value;
            set
            {
                this.value = value;
                string label = kind == "secret" ? string.Join("  ", Enumerable.Range(0, 3)
                    .Select(group => string.Concat(Enumerable.Range(0, 4).Select(i => group * 4 + i < value.Length ? "● " : "○ "))))
                    : kind is "invite" or "password" ? new string('•',Math.Min(32,value.Length)) : value;
                Content = new TextBlock
                {
                    Text = label, TextWrapping = TextWrapping.Wrap, TextTrimming = TextTrimming.CharacterEllipsis,
                    FontSize = 23, MaxHeight = kind == "long" ? 140 : 70, VerticalAlignment = VerticalAlignment.Center
                };
                AutomationProperties.SetName(this, title + (kind is "secret" or "invite" or "password" ? "" : " " + value));
            }
        }
    }

    private readonly List<FieldButton?> fields = [];
    private FieldButton? selectedField;
    private MemberPad? fieldPad;

    private FieldButton Input(string label, string initial = "", string kind = "text")
    {
        var box = new FieldButton(kind, label)
        {
            Text = initial, MinHeight = kind == "long" ? 112 : 70,
            FontWeight = FontWeights.Normal, Padding = new Thickness(16, 8, 16, 8),
            HorizontalContentAlignment = kind is "integer" or "secret" or "eight_digits" ? HorizontalAlignment.Center : HorizontalAlignment.Left,
            Margin = new Thickness(0, 6, 0, 14), Background = Brushes.White
        };
        BindPress(box, () => OpenPad(box));
        fields.Add(box);
        Body.Children.Add(box);
        if (kind == "secret") box.Loaded += (_, _) => { if (fields.Contains(box)) OpenPad(box); };
        return box;
    }

    private void ResetFields()
    {
        DismissPad();
        foreach (var item in fields) if (item != null) item.Text = "";
        fields.Clear();
    }

    private void DismissPad()
    {
        selectedField?.ClearValue(BorderBrushProperty);
        selectedField?.ClearValue(BorderThicknessProperty);
        selectedField = null;
        fieldPad?.Reset();
        fieldPad = null;
        FormKeys.Children.Clear();
        FormKeys.Visibility = Visibility.Collapsed;
    }

    private void OpenPad(FieldButton field)
    {
        DismissPad();
        selectedField = field;
        var pad = new MemberPad(field.Kind, field.Text, language == 0);
        fieldPad = pad;
        field.BorderBrush = (Brush)FindResource("Accent");
        field.BorderThickness = new Thickness(2);
        var next = fields.ElementAtOrDefault(fields.IndexOf(field) + 1);
        var toolbar = new DockPanel();
        var close = PadKey("닫기","키보드 닫기",DismissPad);
        close.Width = 100;
        DockPanel.SetDock(close,Dock.Left);
        toolbar.Children.Add(close);
        var label = next == null ? "완료" : "다음";
        var done = PadKey(label,label,() => { if (next == null) DismissPad(); else OpenPad(next); });
        done.Width = 124;
        done.Background = (Brush)FindResource("Accent");
        done.Foreground = (Brush)FindResource("OnAccent");
        DockPanel.SetDock(done,Dock.Right);
        toolbar.Children.Add(done);
        var keys = new StackPanel();
        if (pad.Mode != MemberPad.Layout.Digits)
        {
            var clear = PadKey("×","전체 지우기",() => Type("지우기"));
            clear.Width = 56;
            DockPanel.SetDock(clear,Dock.Right);
            toolbar.Children.Add(clear);
        }
        toolbar.Children.Add(new TextBlock
        {
            Text = field.Title, FontSize = 20, TextTrimming = TextTrimming.CharacterEllipsis,
            VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(12, 0, 12, 0)
        });
        FormKeys.Children.Add(toolbar);
        FormKeys.Children.Add(keys);
        DrawPad(keys,pad,Type,true);
        FormKeys.Visibility = Visibility.Visible;
        field.Focus();
        field.Dispatcher.InvokeAsync(() =>
        {
            if (field == selectedField) field.BringIntoView(new Rect(0,-52,field.ActualWidth,field.ActualHeight + 76));
        },System.Windows.Threading.DispatcherPriority.Loaded);

        void Type(string key)
        {
            if (selectedField != field) return;
            var mode = (pad.Mode, pad.Shifted);
            pad.Press(key);
            field.Text = pad.Response ?? "";
            if (mode != (pad.Mode, pad.Shifted)) DrawPad(keys,pad,Type,true);
        }
    }
}
