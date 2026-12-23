using System.Globalization;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using MovePass.Terminal;

namespace MovePass.Kiosk;

public partial class MainWindow
{
    private Entry CalendarEditor(Question q, string title)
    {
        string selected = q.Initial;
        bool date = q.Kind == "date";
        var area = new StackPanel();
        var control = new Button { HorizontalContentAlignment = HorizontalAlignment.Center };
        AutomationProperties.SetName(control,title);
        void Display()
        {
            area.Children.Clear();
            control.Content = selected.Length > 0 ? selected : T(date ? "날짜 선택" : "시간 선택");
        }
        Display();
        Body.Children.Add(control);
        Body.Children.Add(area);
        BindPress(control, () =>
        {
            DismissPad();
            if (area.Children.Count > 0) { Display(); return; }
            var now = DateTimeOffset.UtcNow.ToOffset(TimeSpan.FromHours(9));
            Func<string> read;
            if (date)
            {
                var calendar = new System.Windows.Controls.Calendar
                {
                    Language = System.Windows.Markup.XmlLanguage.GetLanguage(Languages[language].Code),
                    SelectionMode = CalendarSelectionMode.SingleDate
                };
                calendar.SelectedDate = DateTime.TryParseExact(selected,"yyyy-MM-dd",
                    CultureInfo.InvariantCulture,DateTimeStyles.None,out var parsed) ? parsed : now.Date;
                calendar.DisplayDate = calendar.SelectedDate.Value;
                area.Children.Add(new Viewbox { Child = calendar, MaxWidth = 530, Height = 445 });
                read = () => calendar.SelectedDate?.ToString("yyyy-MM-dd",CultureInfo.InvariantCulture) ?? selected;
            }
            else
            {
                var columns = new UniformGrid { Columns = 2, Margin = new Thickness(0,8,0,8) };
                area.Children.Add(columns);
                ListBox Select(string label, int count, int initial)
                {
                    var box = new ListBox { Height = 240, FontSize = 23, Margin = new Thickness(4) };
                    AutomationProperties.SetName(box,T(label));
                    ScrollViewer.SetPanningMode(box,PanningMode.VerticalOnly);
                    for (int n = 0; n < count; ++n)
                        box.Items.Add(new ListBoxItem { Content = n.ToString("00",CultureInfo.InvariantCulture),
                            MinHeight = 58, HorizontalContentAlignment = HorizontalAlignment.Center,
                            VerticalContentAlignment = VerticalAlignment.Center });
                    box.SelectedIndex = initial;
                    box.Loaded += (_,_) => box.ScrollIntoView(box.SelectedItem);
                    columns.Children.Add(box);
                    return box;
                }
                var value = TimeOnly.TryParseExact(selected,"HH:mm",CultureInfo.InvariantCulture,
                    DateTimeStyles.None,out var parsed) ? parsed : new TimeOnly(now.Hour,now.Minute);
                var hours = Select("시",24,value.Hour);
                var minutes = Select("분",60,value.Minute);
                read = () => FormattableString.Invariant($"{hours.SelectedIndex:00}:{minutes.SelectedIndex:00}");
            }
            var buttons = new UniformGrid { Columns = q.Required ? 1 : 2 };
            area.Children.Add(buttons);
            if (!q.Required) Choice("지우기",() => { selected = ""; Display(); },container:buttons);
            Choice("확인",() => { selected = read(); Display(); },true,container:buttons);
            area.UpdateLayout();
            area.BringIntoView();
        });
        return new Entry(q,control,() => selected);
    }

    private void ShowCalendar(ReservationCalendar month)
    {
        string[] week = ["일","월","화","수","목","금","토"];
        string[] periods = ["오전","오후","저녁"];
        string title = FormattableString.Invariant($"{month.Year:0000}. {month.Month:00}");
        var area = new StackPanel { Margin = new Thickness(-4,10,-4,10) };
        Body.Children.Add(area);

        void Open(string command) => _ = Run(ct => Desk(command, new(), ct),LoadingLayout.Calendar);
        UniformGrid Row(int columns)
        {
            var grid = new UniformGrid { Columns = columns };
            area.Children.Add(grid);
            return grid;
        }
        void Press(Panel host, string caption, bool enabled, Action action, bool selected = false,
            string? name = null, bool strike = false)
        {
            var button = new Button
            {
                Margin = new Thickness(4), Padding = new Thickness(2,6,2,6),
                MinHeight = 62, IsEnabled = enabled, HorizontalContentAlignment = HorizontalAlignment.Center,
                Content = new TextBlock { Text = caption, TextAlignment = TextAlignment.Center,
                    FontSize = caption.Contains('\n') ? 16 : 21, TextWrapping = TextWrapping.Wrap,
                    TextDecorations = strike ? TextDecorations.Strikethrough : null }
            };
            if (!enabled)
            {
                button.Background = new SolidColorBrush(Color.FromRgb(235,239,245));
                button.Foreground = (Brush)FindResource("Secondary");
            }
            if (enabled && selected)
            {
                button.Foreground = button.BorderBrush = (Brush)FindResource("Accent");
                button.BorderThickness = new Thickness(2);
            }
            AutomationProperties.SetName(button,name ?? caption);
            if (enabled) BindPress(button, () => { visit?.Touch(); action(); });
            host.Children.Add(button);
        }
        void Caption(Panel host, string caption, bool header) => host.Children.Add(new TextBlock
        {
            Text = caption, FontSize = header ? 24 : 18, FontWeight = FontWeights.SemiBold,
            Foreground = (Brush)FindResource(header ? "Ink" : "Secondary"),
            HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(0,10,0,10)
        });
        void Dates()
        {
            area.Children.Clear();
            var nav = Row(3);
            Press(nav,"‹",month.Previous.Length > 0,() => Open(month.Previous),name:T("이전 달"));
            Caption(nav,title,true);
            Press(nav,"›",month.Next.Length > 0,() => Open(month.Next),name:T("다음 달"));
            var names = Row(7);
            foreach (string item in week) Caption(names,T(item),false);
            var grid = Row(7);
            grid.FirstColumn = month.Weekday;
            for (int i = 0; i < month.Slots.Length; ++i)
            {
                int day = i + 1;
                string text = day.ToString(CultureInfo.InvariantCulture);
                bool today = month.Today == day;
                if (today) text += "\n" + T("오늘");
                Press(grid,text,month.Slots[i].Contains('1'),
                    () => Times(day,month.Times(day).First(t => t.Enabled).Period),
                    today,title + ". " + text + " " + T(week[(i + month.Weekday) % 7]));
            }
            Scroller.ScrollToTop();
        }
        void Times(int day, int period)
        {
            area.Children.Clear();
            var times = month.Times(day);
            var nav = Row(2);
            Caption(nav,title + day.ToString("'. '00",CultureInfo.InvariantCulture),true);
            Press(nav,T("날짜 변경"),true,Dates);
            var tabs = Row(3);
            for (int i = 0; i < periods.Length; i++)
            {
                int index = i;
                Press(tabs,T(periods[i]),times.Any(t => t.Period == index && t.Enabled),
                    () => Times(day,index),period == index);
            }
            var grid = Row(4);
            foreach (var time in times.Where(t => t.Period == period))
            {
                Press(grid,time.Caption,time.Enabled,() => _ = Run(ct => Desk(month.Confirm,new()
                {
                    ["day"] = day.ToString(CultureInfo.InvariantCulture),
                    ["minute"] = time.Minute.ToString(CultureInfo.InvariantCulture)
                },ct),LoadingLayout.Form),strike:!time.Enabled);
            }
            Scroller.ScrollToTop();
        }
        Dates();
        Line(month.Slots.Any(mask => mask.Contains('1')) ? "회색으로 표시된 날짜와 시간은 예약할 수 없어요." :
             "이번 달에는 예약할 수 있는 날짜가 없어요.",18,false,"Secondary");
        Choice("다시 조회", () => Open(month.Refresh));
    }
}
