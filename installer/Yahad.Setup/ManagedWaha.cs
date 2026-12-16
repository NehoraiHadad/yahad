using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using Yahad.Install;
using Yahad.Service;

namespace Yahad.Setup;

internal static class ManagedWaha
{
    // Only native Setup has this capability. No shell, PATH lookup, user
    // Compose file, Docker context, command-line key or captured diagnostics.
    internal static ProcessStartInfo Command(string key)
    {
        var programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        var executable = Path.Combine(programFiles, @"Docker\Docker\resources\cli-plugins\docker-compose.exe");
        var command = new ProcessStartInfo(executable)
        {
            WorkingDirectory = InstallLocations.State,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardInputEncoding = new UTF8Encoding(false)
        };
        command.Environment.Clear();
        command.Environment["SystemRoot"] = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        command.Environment["DOCKER_HOST"] = "npipe:////./pipe/dockerDesktopLinuxEngine";
        command.Environment["DOCKER_CONFIG"] = InstallLocations.State;
        command.Environment["COMPOSE_DISABLE_ENV_FILE"] = "1";
        command.Environment["WAHA_API_KEY"] = key;
        foreach (var arg in new[] { "--project-name", "yahad-waha", "-f", "-", "up", "-d" })
            command.ArgumentList.Add(arg);
        return command;
    }

    // Run after commit. A missing Desktop, offline registry or failed check
    // must leave the app and any prior Baileys connection usable.
    internal static async Task<bool> PrepareAsync()
    {
        try
        {
            var path = Path.Combine(InstallLocations.State, "Secrets", InstalledLaunch.WahaSecret);
            var key = Encoding.ASCII.GetString(NativeInstallFiles.ReadRecord(path, 64));
            if (key.Length != 64 || !key.All(char.IsAsciiHexDigit)) return false;
            var command = Command(key);
            if (!File.Exists(command.FileName)) return false;
            WindowsFileBoundary.RequireNoLink(command.FileName, false);
            using var spec = typeof(ManagedWaha).Assembly.GetManifestResourceStream("waha.compose.yaml")!;
            using var process = Process.Start(command)!;
            using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(4));
            try
            {
                var stdout = process.StandardOutput.BaseStream.CopyToAsync(Stream.Null, deadline.Token);
                var stderr = process.StandardError.BaseStream.CopyToAsync(Stream.Null, deadline.Token);
                await spec.CopyToAsync(process.StandardInput.BaseStream, deadline.Token);
                process.StandardInput.Close();
                await Task.WhenAll(stdout, stderr, process.WaitForExitAsync(deadline.Token));
                if (process.ExitCode != 0) return false;
            }
            finally
            {
                if (!process.HasExited) process.Kill(true);
            }
            using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false })
                { Timeout = TimeSpan.FromSeconds(2), MaxResponseContentBufferSize = 4096 };
            http.DefaultRequestHeaders.Add("X-Api-Key", key);
            for (var attempt = 0; attempt < 30; attempt++)
            {
                try
                {
                    var body = await http.GetStringAsync("http://127.0.0.1:3100/api/server/version", deadline.Token);
                    using var info = JsonDocument.Parse(body);
                    return info.RootElement.GetProperty("engine").GetString() == "GOWS" &&
                           info.RootElement.GetProperty("version").GetString() == "2026.11.1";
                }
                catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
                {
                    await Task.Delay(2000, deadline.Token);
                }
            }
        }
        catch (Exception) { return false; }
        return false;
    }
}
