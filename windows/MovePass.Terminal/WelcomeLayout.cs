namespace MovePass.Terminal;

// Dimensions are in device-independent pixels. The start action is always outside the scroller.
public readonly record struct WelcomeLayout(int LanguageColumns, bool PinLanguages, double TitleSize)
{
    public static WelcomeLayout Measure(double width, double height, bool large)
    {
        int columns = width >= (large ? 850 : 735) ? 4 : width >= (large ? 376 : 320) ? 2 : 1;
        int rows = 4 / columns;
        // Reserve room for the header, assistance controls, start action and a readable greeting.
        bool pin = height >= (large ? 442 : 410) + rows * 72;
        double size = Math.Clamp((width - 65) / 11.9, 25, height < 800 ? 47 : 64);
        return new WelcomeLayout(columns, pin, size * (large ? 1.22 : 1));
    }
}
