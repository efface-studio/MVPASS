using System.Windows;
using System.Windows.Media;
using MovePass.Terminal;

namespace MovePass.Kiosk;

internal enum LoadingLayout { Startup, List, Form, Calendar, Result, Management }

// Paint static geometry only, without sampling or reusing the outgoing screen.
internal sealed class KioskSkeleton(LoadingLayout layout) : FrameworkElement
{
    private static readonly Brush Fill = new SolidColorBrush(Color.FromRgb(235,238,243));

    public static LoadingLayout Next(DeskPage screen, Step action)
    {
        if (screen.Stage == "schedule" && action.Caption == "날짜와 시간 선택") return LoadingLayout.Calendar;
        if (screen.Stage == "intake") return action.Graphic == "history" ? LoadingLayout.Form : LoadingLayout.List;
        if (screen.Stage is "catalog" or "clubs" or "club" or "schedule" or "summary" or "history")
            return LoadingLayout.Form;
        return LoadingLayout.Result;
    }

    public string Message => layout switch
    {
        LoadingLayout.Startup => "기기 정보를 확인하고 있습니다",
        LoadingLayout.Management => "관리자 정보를 확인하고 있습니다",
        LoadingLayout.Calendar => "예약 시간을 확인하고 있습니다",
        LoadingLayout.Result => "확인하고 있습니다",
        _ => "화면을 불러오고 있습니다"
    };

    protected override void OnRender(DrawingContext dc)
    {
        var w = ActualWidth;
        var h = Math.Min(850,ActualHeight);
        if (w <= 0 || h <= 0) return;
        var y0 = (ActualHeight-h)/2;
        void Block(double x, double y, double width, double height, double radius = 12) =>
            dc.DrawRoundedRectangle(Fill,null,new Rect(x,y0+y,width,height),radius,radius);
        var heading = Math.Min(h*.06,38);
        if (layout == LoadingLayout.Result)
        {
            var side = Math.Min(114,Math.Min(h*.16,w*.24));
            Block((w-side)/2,h*.22,side,side,side/2);
            Block(w*.30,h*.45,w*.40,heading);
            Block(w*.18,h*.57,w*.64,heading*.6);
            return;
        }
        Block(0,h*.04,w*.42,heading);
        Block(0,h*.04+heading*1.42,w*.62,heading*.56);
        switch (layout)
        {
            case LoadingLayout.Startup:
                Block(0,h*.20,w*.72,heading);
                for (var i = 0; i < 3; ++i) Block(i*w*.31,h*.71,w*.28,h*.07,32);
                Block(0,h*.83,w,h*.11,20);
                break;
            case LoadingLayout.Calendar:
                for (var i = 0; i < 35; ++i) Block(i%7*w*.146,i/7*h*.14+h*.24,w*.124,h*.115);
                break;
            case LoadingLayout.List:
                var row = Math.Min(w*.20,h*.14);
                for (var i = 0; i < (h > 670 ? 4 : 3); ++i)
                {
                    var y = i*h*.184+h*.22;
                    Block(0,y,w*.27,row);
                    Block(w*.31,y+row*.09,w*.33,row*.22);
                    Block(w*.31,y+row*.45,w*.52,row*.14);
                    Block(w*.31,y+row*.75,w*.27,row*.13);
                }
                break;
            default:
                for (var i = 0; i < 3; ++i)
                {
                    var y = i*h*.187+h*.23;
                    Block(0,y,w*.22,heading*.54);
                    Block(0,y+h*.053,w,h*.094);
                }
                Block(0,h*.83,w,h*.11);
                break;
        }
    }
}
