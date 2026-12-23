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
        preferenceEnd = Languages[language].Code != Edition.Language || largeText != Edition.Large
            ? Environment.TickCount64 + 60000 : 0;
        LayoutWelcome();
    }

    private void LayoutWelcome()
    {
        if (!welcoming || services == null) return;
        Body.Children.Clear();
        WelcomeActions.Children.Clear();
        var layout = MovePass.Terminal.WelcomeLayout.Measure(ActualWidth, ActualHeight, largeText);
        var size = layout.TitleSize;
        var heading = new TextBlock
        {
            Text = Edition.Greeting(Languages[language].Code,services.WelcomeName,T("{기관명}에\n방문하신 것을 환영합니다!")),
            FontSize = size, FontWeight = FontWeights.Bold, LineHeight = size * 1.34,
            TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(0, Math.Clamp((ActualHeight - 660) / 7, 8, 120), 0, 22)
        };
        AutomationProperties.SetHeadingLevel(heading, AutomationHeadingLevel.Level1);
        AutomationProperties.SetAutomationId(heading, "visit.greeting");
        Body.Children.Add(heading);
        var choices = layout.PinLanguages ? WelcomeActions : Body;
        choices.Children.Add(LanguagesRow(layout.LanguageColumns));
        if (services.Available)
        {
            WelcomeActions.Children.Add(StartButton());
        }
        else
        {
            instruction = "이용 준비 중\n기관 담당자에게 문의해 주세요.";
            Body.Children.Add(new TextBlock
            {
                Text = T(instruction), FontSize = largeText ? 30 : 23, FontWeight = FontWeights.SemiBold,
                TextAlignment = TextAlignment.Center, TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 8, 0, 12)
            });
        }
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
