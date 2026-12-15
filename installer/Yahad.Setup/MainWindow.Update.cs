using System.IO;
using System.Net.Http;
using System.Text.Json;
using Yahad.Install;
using System.Windows;
namespace Yahad.Setup;
public partial class MainWindow
{
    private bool existingUpdateProfile;

    // Advisory only. Offline installation still uses the verified embedded package.
    // Never execute or navigate to a URL supplied by the release response.
    internal static string? NewerStable(JsonElement release,string current)
    {
        if(release.GetProperty("draft").GetBoolean()||release.GetProperty("prerelease").GetBoolean())return null;
        var tag=release.GetProperty("tag_name").GetString();
        if(tag is null||!tag.StartsWith('v')||!SemVer.IsVersion(tag[1..])||SemVer.Compare(tag[1..],current)<=0)return null;
        return release.GetProperty("assets").EnumerateArray().Any(a=>a.GetProperty("name").GetString()=="Yahad.Setup.exe")?tag[1..]:null;
    }
    private async void CheckLatest(object sender,RoutedEventArgs args)
    {
        Loaded-=CheckLatest;
        if(SetupOperation.DisplayVersion() is not {} current)return;
        try
        {
            using var client=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false})
                {Timeout=TimeSpan.FromSeconds(8),MaxResponseContentBufferSize=262144};
            client.DefaultRequestHeaders.UserAgent.ParseAdd("Yahad-Setup/"+current);
            using var listing=JsonDocument.Parse(await client.GetByteArrayAsync("https://api.github.com/repos/NehoraiHadad/yahad/releases/latest"));
            if(!running&&!completed&&NewerStable(listing.RootElement,current) is {} newer)
            {
                LatestSetup.Content="הורדת הגרסה החדשה "+newer+" מ־GitHub";
                LatestSetup.Visibility=Visibility.Visible;
            }
        }
        catch(Exception error)when(error is HttpRequestException or OperationCanceledException or JsonException or InvalidOperationException or KeyNotFoundException)
        { /* No update advice when offline or when metadata is malformed. */ }
    }
    private void LatestSetup_Click(object sender,RoutedEventArgs args)
    {
        if(running||completed)return;
        const string target=SetupErrorCatalog.DownloadPage+"/download/Yahad.Setup.exe";
        try{System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(target){UseShellExecute=true});}
        catch(Exception error)when(error is System.ComponentModel.Win32Exception or InvalidOperationException)
        {Status.Text="פתחו בדפדפן את הכתובת "+target;}
    }
    private void InitializeUpdate(bool existing)
    {
        existingUpdateProfile=existing;
        UpdatePanel.Visibility=!uninstall?Visibility.Visible:Visibility.Collapsed;
        if(existing)
        {
            UpdateChoices.Visibility=Visibility.Collapsed;
            UpdateExplanation.Text="בהתקנה קיימת נשמרים אישור העדכון והבחירה הקיימים. אפשר לשנות אותם בהגדרות של יחד.";
        }
        UpdateLanUi();
    }
    private bool UpdateChoiceReady()=>existingUpdateProfile||UpdateConsent.IsChecked==true;
    private void UpdateChanged(object sender,RoutedEventArgs e)
    {if(UpdatePanel is not null&&Primary is not null&&LanPanel is not null)UpdateLanUi();}
    private UpdateSetupChoice? SelectedUpdateRequest()
    {
        if(uninstall||existingUpdateProfile)return null;
        if(UpdateConsent.IsChecked!=true)throw new IOException("UPDATE_CONSENT_REQUIRED");
        return new(2,true,AutomaticUpdates.IsChecked==true,DateTimeOffset.UtcNow.ToUnixTimeSeconds());
    }
}
