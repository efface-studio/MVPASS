using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using MovePass.Terminal;

internal static class UpdateChecks
{
    public static async Task Run(Action<bool,string> check)
    {
        var hint = JsonSerializer.SerializeToElement(new { ota_current = new { build = UpdateReport.Build, display = 3 } });
        check(UpdateReport.IsCurrent(hint, 3) && !UpdateReport.IsCurrent(hint, 2) &&
            !UpdateReport.IsCurrent(JsonSerializer.SerializeToElement(new { }), 3) &&
            !UpdateReport.IsCurrent(JsonSerializer.SerializeToElement(new { ota_current = false }), 3) &&
            !UpdateReport.IsCurrent(JsonSerializer.SerializeToElement(new {
                ota_current = new { build = UpdateReport.Build - 1, display = 3 }
            }), 3), "동기화된 앱과 화면 일치 시에만 중복 요청 생략");
        check(WelcomeEdition.Default.Background == "lobby" &&
            WelcomeEdition.Default.Greeting("ko","문화원","{기관명}에\n방문하신 것을 환영합니다!") == "문화원에\n방문하신 것을 환영합니다!",
            "로비 배경과 기관명으로 첫 화면 표시");
        var tablet = WelcomeLayout.Measure(800, 1160, false);
        var largeTablet = WelcomeLayout.Measure(800, 1160, true);
        check(tablet.LanguageColumns == 4 && largeTablet.LanguageColumns == 2 &&
            tablet.PinLanguages && largeTablet.PinLanguages && largeTablet.TitleSize > tablet.TitleSize,
            "태블릿 큰 글씨에서는 국기와 언어를 2열로 표시");
        check(WelcomeLayout.Measure(1280,720,true) is { PinLanguages: true, LanguageColumns: 4 } &&
            WelcomeLayout.Measure(640,480,true) is { PinLanguages: false, LanguageColumns: 2 } &&
            WelcomeLayout.Measure(320,568,true) is { PinLanguages: false, LanguageColumns: 1 },
            "높이가 부족하면 언어 선택은 문구와 함께 스크롤");
        var display = new { revision = 3, language = "en", large = true, background = "light",
            en = "Welcome to\n{기관명}", ko = "", zh = "", ja = "" };
        var next = WelcomeEdition.Read(JsonSerializer.SerializeToElement(display));
        check(next.Greeting("en","이페이스","") == "Welcome to\n이페이스" &&
            next.Greeting("ja","A","{기관명}へ") == "Aへ", "환영 문구와 언어별 기본값");
        string token = new('x',43);
        string address = $"https://test.mvpass.kr/v1/install/updates/{token}/8/MVPASS-Windows-x64.zip?until=1600&proof={token}";
        byte[] Bundle(string file)
        {
            using var output = new MemoryStream();
            using (var zip = new ZipArchive(output,ZipArchiveMode.Create,true))
            {
                using var entry = zip.CreateEntry(file).Open();
                entry.Write(new byte[1048576]);
            }
            return output.ToArray();
        }
        var package = Bundle("MVPASS.exe");
        var offer = new { platform="windows", name="MVPASS-Windows-x64.zip", url=address,
            revision=8, build=UpdateReport.Build+1, version="1.0.0", until=1600,
            size=package.Length, sha256=Convert.ToHexStringLower(SHA256.HashData(package)) };
        var response = new { action="ota",platform="windows",display,app=offer };
        var plan = UpdatePlan.Read(JsonSerializer.SerializeToElement(response),1000,1,0);
        check(plan.Display == next && plan.App?.Build==offer.build, "Windows 업데이트 정보 확인");
        bool Reject(object value,long now=1000,long last=0)
        {
            try { AppEdition.Read(JsonSerializer.SerializeToElement(value),now,last); return false; }
            catch (InvalidDataException) { return true; }
        }
        check(Reject(offer with { build=UpdateReport.Build }) && Reject(offer,1600) && Reject(offer,1000,9)
            && Reject(offer with { url=address.Replace(".kr/",".kr.example/") }), "낮은 빌드와 만료·외부 링크 거부");
        using var work = new MemoryStream();
        using var target = new MemoryStream();
        await UpdateArchive.VerifyAsync(new MemoryStream(package),work,plan.App!,default);
        await UpdateArchive.UnpackAsync(work,target,default);
        check(target.Length==1048576, "배포 ZIP 해시 및 설치 파일 길이");
        async Task<bool> Block(Func<Task> run)
        {
            try { await run(); return false; } catch (InvalidDataException) { return true; }
        }
        package[0]++;
        check(await Block(()=>UpdateArchive.VerifyAsync(new MemoryStream(package),work,plan.App!,default))
            && await Block(()=>UpdateArchive.UnpackAsync(new MemoryStream(Bundle("../MVPASS.exe")),target,default)),
            "변경된 파일과 압축 경로 이탈 거부");
        ExerciseHandoff(check);
    }

    private static void ExerciseHandoff(Action<bool,string> check)
    {
        var temp = Directory.CreateTempSubdirectory("MovePass-release-");
        try
        {
            var id = Guid.NewGuid();
            var target = Path.Combine(temp.FullName,"MVPASS.exe");
            var next = Path.Combine(temp.FullName,$"MVPASS.update-{id:N}.exe");
            var staged = next+".new";
            var backup = next+".previous";
            static string Hash(string s) => Convert.ToHexStringLower(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(s)));
            int starts = 0, resets = 0;
            bool Apply(string title, string expected, string actual, Func<bool> startup)
            {
                File.WriteAllText(target,title);
                File.WriteAllText(staged,actual);
                starts = resets = 0;
                return UpdateSwap.Install(temp.FullName,id,Hash("previous"),Hash(expected),
                    () => {starts++; return startup();},
                    () => {if (File.ReadAllText(target)=="previous") resets++;});
            }
            bool Recovered() => File.ReadAllText(target)=="previous" && !File.Exists(backup) && resets==1;
            check(Apply("previous","next","next",()=>File.ReadAllText(target)=="next") &&
                starts==1 && resets==0 && !File.Exists(staged) && !File.Exists(backup), "실행 파일 교체 후 첫 화면 응답 확인");
            check(!Apply("previous","next","next",()=>false) && starts==1 && Recovered(), "시작 응답 실패 시 직전 빌드 복원");
            check(!Apply("previous","next","next",()=>throw new IOException()) &&
                starts==1 && Recovered(), "실행 예외 시 직전 빌드 복원");
            check(!Apply("previous","next","corrupted",()=>true) && starts==0 && Recovered(), "재검사 실패 시 기존 빌드만 재시작");
            check(!Apply("unknown","next","next",()=>true) && starts==0 && resets==0 &&
                File.ReadAllText(target)=="unknown", "사전 승인한 파일만 교체");
            check(!Apply("previous","next","next",()=>{ File.WriteAllText(backup,"invalid"); return false; }) &&
                starts==1 && resets==0 && File.ReadAllText(target)=="next", "변경된 복구 파일을 실행하지 않음");
            check(!Apply("previous","next","next",()=>true) && starts==0 && resets==1 &&
                File.ReadAllText(backup)=="invalid", "이전 작업의 백업 파일은 덮어쓰지 않음");
        }
        finally { temp.Delete(recursive:true); }
    }
}
