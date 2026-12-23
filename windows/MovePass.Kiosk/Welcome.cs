using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;

namespace MovePass.Kiosk;

public partial class MainWindow
{
    private bool welcoming;
    private MovePass.Terminal.WelcomeEdition Edition => vault?.Display ?? MovePass.Terminal.WelcomeEdition.Default;

    private void OnSettings(object sender, RoutedEventArgs args)
    {
        if (visit == null && services?.Operator == true && !busy && !HelpOverlay.IsVisible) Unlock();
    }

    private void ShowWelcome()
    {
        ResetVisit();
        if (services == null) return;
        Screen("", welcome: true);
        WelcomeBackdrop.Opacity = Edition.Background switch { "white" => 0, "light" => .35, _ => 1 };
        Body.MaxWidth = 900;
        var content = new Grid { MinHeight = Math.Max(310, ActualHeight - 265) };
        content.RowDefinitions.Add(new RowDefinition());
        content.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        var size = Math.Clamp((ActualWidth - 65) / 11.9, 25, ActualHeight < 800 ? 47 : 64) * (largeText ? 1.22 : 1);
        var heading = new TextBlock
        {
            Text = Edition.Greeting(Languages[language].Code,services.WelcomeName,T("{기관명}에\n방문하신 것을 환영합니다!")),
            FontSize = size, FontWeight = FontWeights.Bold, LineHeight = size * 1.34,
            TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(0, Math.Clamp((ActualHeight - 660) / 7, 8, 120), 0, 22)
        };
        AutomationProperties.SetHeadingLevel(heading, AutomationHeadingLevel.Level1);
        AutomationProperties.SetAutomationId(heading, "visit.greeting");
        content.Children.Add(heading);
        var choices = new StackPanel();
        Grid.SetRow(choices, 1);
        choices.Children.Add(LanguagesRow());
        if (services.Available)
        {
            choices.Children.Add(StartButton());
        }
        else
        {
            instruction = "이용 준비 중\n기관 담당자에게 문의해 주세요.";
            choices.Children.Add(new TextBlock
            {
                Text = T(instruction), FontSize = largeText ? 30 : 23, FontWeight = FontWeights.SemiBold,
                TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 8, 0, 12)
            });
        }
        content.Children.Add(choices);
        Body.Children.Add(content);
    }

    private Button StartButton()
    {
        var start = new Button
        {
            Tag = "WelcomeAction", Content = T("시작하기") + "  →", Style = (Style)FindResource("Action"),
            MinHeight = ActualHeight < 800 ? 76 : 96, FontSize = largeText ? 38 : 31, FontWeight = FontWeights.Bold,
            HorizontalContentAlignment = HorizontalAlignment.Center
        };
        BindPress(start, ShowMenu);
        AutomationProperties.SetName(start, T("시작하기"));
        AutomationProperties.SetAutomationId(start, "visit.begin");
        return start;
    }
}
