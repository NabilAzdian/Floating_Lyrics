using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using Windows.Media.Control;
using Windows.Storage.Streams;

namespace SmtcBridge;

internal sealed record SessionOption(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("name")] string Name
);

internal sealed record MediaStatePayload(
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("artist")] string Artist,
    [property: JsonPropertyName("album")] string Album,
    [property: JsonPropertyName("sourceAppId")] string SourceAppId,
    [property: JsonPropertyName("availableSessions")] IReadOnlyList<SessionOption> AvailableSessions,
    [property: JsonPropertyName("thumbnailKey")] string ThumbnailKey,
    [property: JsonPropertyName("thumbnailBase64")] string? ThumbnailBase64,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("positionMs")] long PositionMs,
    [property: JsonPropertyName("durationMs")] long DurationMs,
    [property: JsonPropertyName("lastUpdatedUnixMs")] long LastUpdatedUnixMs,
    [property: JsonPropertyName("playbackRate")] double PlaybackRate,
    [property: JsonPropertyName("canSeek")] bool CanSeek,
    [property: JsonPropertyName("canPrev")] bool CanPrev,
    [property: JsonPropertyName("canNext")] bool CanNext,
    [property: JsonPropertyName("isAutoSelected")] bool IsAutoSelected
);

[JsonSourceGenerationOptions(WriteIndented = false)]
[JsonSerializable(typeof(MediaStatePayload))]
[JsonSerializable(typeof(SessionOption))]
[JsonSerializable(typeof(List<SessionOption>))]
internal sealed partial class BridgeJsonContext : JsonSerializerContext
{
}

internal enum EmitTrigger
{
    SessionBinding,
    MediaProperties,
    PlaybackInfo,
    Timeline,
}

internal static class Program
{
    private static readonly BridgeJsonContext Json = new(new JsonSerializerOptions
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = false
    });

    private static readonly TimeSpan NullThumbnailRetryInterval = TimeSpan.FromSeconds(2);

    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static readonly CancellationTokenSource ShutdownCts = new();

    private static GlobalSystemMediaTransportControlsSessionManager? _manager;
    private static GlobalSystemMediaTransportControlsSession? _trackedSession;
    private static string? _selectedSourceAppId;
    private static HashSet<string> _ignoredAppIds = new(StringComparer.OrdinalIgnoreCase);

    // Thumbnail cache state (all guarded by Gate)
    private static string? _lastReadKey;          // key of the last thumbnail stream read
    private static bool _lastReadWasNull;          // last read returned no content
    private static DateTime _lastNullReadAtUtc = DateTime.MinValue;
    private static string? _lastSentThumbnail;     // content the consumer currently holds (as far as we know)
    private static string? _lastEmittedKey;        // thumbnailKey of the last emitted payload
    private static bool _forceThumbnail;           // set by "refresh"

    public static async Task<int> Main()
    {
        var utf8NoBom = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);
        Console.InputEncoding = utf8NoBom;
        Console.OutputEncoding = utf8NoBom;

        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            ShutdownCts.Cancel();
        };

        try
        {
            _manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            _manager.CurrentSessionChanged += OnCurrentSessionChanged;
            _manager.SessionsChanged += OnSessionsChanged;

            await RefreshSessionBindingAndEmitAsync();

            await ReadCommandsLoopAsync(ShutdownCts.Token);
            return 0;
        }
        catch (OperationCanceledException)
        {
            return 0;
        }
        catch (Exception ex)
        {
            await Console.Error.WriteLineAsync($"[SmtcBridge] Fatal error: {ex}");
            return 1;
        }
        finally
        {
            ShutdownCts.Cancel();
            await Gate.WaitAsync();
            try
            {
                DetachTrackedSession();
                if (_manager is not null)
                {
                    _manager.CurrentSessionChanged -= OnCurrentSessionChanged;
                    _manager.SessionsChanged -= OnSessionsChanged;
                }
            }
            catch
            {
                // Ignore COM teardown errors
            }
            finally
            {
                Gate.Release();
            }
        }
    }

    private static void OnCurrentSessionChanged(
        GlobalSystemMediaTransportControlsSessionManager sender,
        CurrentSessionChangedEventArgs args)
    {
        _ = Task.Run(RefreshSessionBindingAndEmitAsync);
    }

    private static void OnSessionsChanged(
        GlobalSystemMediaTransportControlsSessionManager sender,
        SessionsChangedEventArgs args)
    {
        _ = Task.Run(RefreshSessionBindingAndEmitAsync);
    }

    private static void OnMediaPropertiesChanged(
        GlobalSystemMediaTransportControlsSession sender,
        MediaPropertiesChangedEventArgs args)
    {
        _ = Task.Run(() => EmitIfActiveAsync(sender, EmitTrigger.MediaProperties));
    }

    private static void OnPlaybackInfoChanged(
        GlobalSystemMediaTransportControlsSession sender,
        PlaybackInfoChangedEventArgs args)
    {
        _ = Task.Run(() => EmitIfActiveAsync(sender, EmitTrigger.PlaybackInfo));
    }

    private static void OnTimelinePropertiesChanged(
        GlobalSystemMediaTransportControlsSession sender,
        TimelinePropertiesChangedEventArgs args)
    {
        _ = Task.Run(() => EmitIfActiveAsync(sender, EmitTrigger.Timeline));
    }

    private static async Task RefreshSessionBindingAndEmitAsync()
    {
        if (ShutdownCts.IsCancellationRequested) return;

        await Gate.WaitAsync();
        try
        {
            if (_manager is null || ShutdownCts.IsCancellationRequested) return;

            var sessions = _manager.GetSessions();
            var target = ResolveTargetSession(sessions, _manager.GetCurrentSession());

            var sessionSwitched = false;
            if (!ReferenceEquals(_trackedSession, target))
            {
                sessionSwitched = true;
                DetachTrackedSession();
                _trackedSession = target;
                if (_trackedSession is not null)
                {
                    _trackedSession.MediaPropertiesChanged += OnMediaPropertiesChanged;
                    _trackedSession.PlaybackInfoChanged += OnPlaybackInfoChanged;
                    _trackedSession.TimelinePropertiesChanged += OnTimelinePropertiesChanged;
                }
            }

            await EmitSnapshotLockedAsync(_trackedSession, sessions, EmitTrigger.SessionBinding, sessionSwitched);
        }
        catch (Exception ex)
        {
            await Console.Error.WriteLineAsync($"[SmtcBridge] Refresh error: {ex.Message}");
        }
        finally
        {
            Gate.Release();
        }
    }

    private static async Task EmitIfActiveAsync(GlobalSystemMediaTransportControlsSession sender, EmitTrigger trigger)
    {
        if (ShutdownCts.IsCancellationRequested) return;

        await Gate.WaitAsync();
        try
        {
            if (_manager is null || ShutdownCts.IsCancellationRequested) return;
            if (!ReferenceEquals(_trackedSession, sender)) return;

            var sessions = _manager.GetSessions();
            await EmitSnapshotLockedAsync(_trackedSession, sessions, trigger, sessionSwitched: false);
        }
        catch (Exception ex)
        {
            await Console.Error.WriteLineAsync($"[SmtcBridge] Event emit error: {ex.Message}");
        }
        finally
        {
            Gate.Release();
        }
    }

    private static string SafeAppId(GlobalSystemMediaTransportControlsSession session)
    {
        try
        {
            return session.SourceAppUserModelId ?? string.Empty;
        }
        catch
        {
            return string.Empty;
        }
    }

    private static bool IsIgnored(GlobalSystemMediaTransportControlsSession session)
    {
        if (_ignoredAppIds.Count == 0) return false;
        var id = SafeAppId(session);
        return id.Length > 0 && _ignoredAppIds.Contains(id);
    }

    private static GlobalSystemMediaTransportControlsSession? ResolveTargetSession(
        IReadOnlyList<GlobalSystemMediaTransportControlsSession> sessions,
        GlobalSystemMediaTransportControlsSession? currentSession)
    {
        if (!string.IsNullOrWhiteSpace(_selectedSourceAppId))
        {
            if (_ignoredAppIds.Contains(_selectedSourceAppId))
            {
                _selectedSourceAppId = null;
            }
            else
            {
                foreach (var session in sessions)
                {
                    if (string.Equals(SafeAppId(session), _selectedSourceAppId, StringComparison.OrdinalIgnoreCase))
                    {
                        return session;
                    }
                }

                // Selected app closed; fall back to auto mode
                _selectedSourceAppId = null;
            }
        }

        if (currentSession is not null && !IsIgnored(currentSession))
        {
            return currentSession;
        }

        foreach (var session in sessions)
        {
            if (!IsIgnored(session)) return session;
        }

        return null;
    }

    private static void DetachTrackedSession()
    {
        if (_trackedSession is null) return;

        try
        {
            _trackedSession.MediaPropertiesChanged -= OnMediaPropertiesChanged;
            _trackedSession.PlaybackInfoChanged -= OnPlaybackInfoChanged;
            _trackedSession.TimelinePropertiesChanged -= OnTimelinePropertiesChanged;
        }
        catch
        {
            // Ignore errors if the underlying COM object already disconnected
        }

        _trackedSession = null;
    }

    private static async Task EmitSnapshotLockedAsync(
        GlobalSystemMediaTransportControlsSession? session,
        IReadOnlyList<GlobalSystemMediaTransportControlsSession> sessions,
        EmitTrigger trigger,
        bool sessionSwitched)
    {
        var availableSessions = BuildSessionOptions(sessions);
        var force = _forceThumbnail;
        _forceThumbnail = false;
        var isAuto = _selectedSourceAppId is null;

        if (session is null)
        {
            // Consumer clears art because the key changes to "" with a null thumbnail.
            _lastEmittedKey = string.Empty;
            _lastSentThumbnail = null;
            _lastReadKey = null;
            _lastReadWasNull = false;

            var emptyPayload = new MediaStatePayload(
                Title: string.Empty,
                Artist: string.Empty,
                Album: string.Empty,
                SourceAppId: string.Empty,
                AvailableSessions: availableSessions,
                ThumbnailKey: string.Empty,
                ThumbnailBase64: null,
                Status: "stopped",
                PositionMs: 0,
                DurationMs: 0,
                LastUpdatedUnixMs: DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                PlaybackRate: 1.0,
                CanSeek: false,
                CanPrev: false,
                CanNext: false,
                IsAutoSelected: isAuto
            );
            WriteJsonLine(emptyPayload);
            return;
        }

        string sourceAppId = SafeAppId(session);

        string title = string.Empty;
        string artist = string.Empty;
        string album = string.Empty;
        IRandomAccessStreamReference? thumbnailRef = null;

        try
        {
            var mediaProps = await session.TryGetMediaPropertiesAsync();
            if (mediaProps is not null)
            {
                title = mediaProps.Title ?? string.Empty;
                artist = mediaProps.Artist ?? string.Empty;
                album = mediaProps.AlbumTitle ?? string.Empty;
                thumbnailRef = mediaProps.Thumbnail;
            }
        }
        catch (Exception ex)
        {
            await Console.Error.WriteLineAsync($"[SmtcBridge] MediaProperties read warning: {ex.Message}");
        }

        var thumbnailKey = $"{sourceAppId}|{title}|{artist}|{album}";
        var thumbnailToSend = await ResolveThumbnailToSendAsync(thumbnailRef, thumbnailKey, trigger, sessionSwitched, force);

        string status = "stopped";
        bool canSeek = false;
        bool canPrev = false;
        bool canNext = false;
        double playbackRate = 1.0;

        try
        {
            var playback = session.GetPlaybackInfo();
            if (playback is not null)
            {
                status = playback.PlaybackStatus switch
                {
                    GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing => "playing",
                    GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused => "paused",
                    _ => "stopped"
                };

                var rate = playback.PlaybackRate;
                if (rate.HasValue && !double.IsNaN(rate.Value) && !double.IsInfinity(rate.Value) && rate.Value > 0)
                {
                    playbackRate = rate.Value;
                }

                var controls = playback.Controls;
                if (controls is not null)
                {
                    canSeek = controls.IsPlaybackPositionEnabled;
                    canPrev = controls.IsPreviousEnabled;
                    canNext = controls.IsNextEnabled;
                }
            }
        }
        catch (Exception ex)
        {
            await Console.Error.WriteLineAsync($"[SmtcBridge] PlaybackInfo read warning: {ex.Message}");
        }

        long positionMs = 0;
        long durationMs = 0;
        long lastUpdatedUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        try
        {
            var timeline = session.GetTimelineProperties();
            if (timeline is not null)
            {
                var start = timeline.StartTime;
                var end = timeline.EndTime;
                var pos = timeline.Position;

                durationMs = Math.Max(0L, (long)(end - start).TotalMilliseconds);
                positionMs = Math.Max(0L, (long)(pos - start).TotalMilliseconds);

                if (durationMs > 0 && positionMs > durationMs)
                {
                    positionMs = durationMs;
                }

                var updated = timeline.LastUpdatedTime;
                var now = DateTimeOffset.UtcNow;
                if (updated.Year >= 2000 && updated <= now.AddSeconds(5))
                {
                    lastUpdatedUnixMs = updated.ToUnixTimeMilliseconds();
                }
            }
        }
        catch (Exception ex)
        {
            await Console.Error.WriteLineAsync($"[SmtcBridge] TimelineProperties read warning: {ex.Message}");
        }

        var payload = new MediaStatePayload(
            Title: title,
            Artist: artist,
            Album: album,
            SourceAppId: sourceAppId,
            AvailableSessions: availableSessions,
            ThumbnailKey: thumbnailKey,
            ThumbnailBase64: thumbnailToSend,
            Status: status,
            PositionMs: positionMs,
            DurationMs: durationMs,
            LastUpdatedUnixMs: lastUpdatedUnixMs,
            PlaybackRate: playbackRate,
            CanSeek: canSeek,
            CanPrev: canPrev,
            CanNext: canNext,
            IsAutoSelected: isAuto
        );

        WriteJsonLine(payload);
    }

    /// <summary>
    /// Decides whether to read the thumbnail stream and whether its content must be included.
    /// Consumer contract: non-null => replace art; null + new key => clear art; null + same key => keep art.
    /// Must be called under Gate.
    /// </summary>
    private static async Task<string?> ResolveThumbnailToSendAsync(
        IRandomAccessStreamReference? thumbnailRef,
        string key,
        EmitTrigger trigger,
        bool sessionSwitched,
        bool force)
    {
        var nowUtc = DateTime.UtcNow;
        var keyChanged = !string.Equals(key, _lastReadKey, StringComparison.Ordinal);
        var nullRetryDue = _lastReadWasNull && (nowUtc - _lastNullReadAtUtc) >= NullThumbnailRetryInterval;
        var shouldRead = keyChanged
            || trigger == EmitTrigger.MediaProperties
            || sessionSwitched
            || force
            || nullRetryDue;

        var emittedKeyChanged = !string.Equals(key, _lastEmittedKey, StringComparison.Ordinal);
        string? toSend = null;

        if (shouldRead)
        {
            var content = await ReadThumbnailBase64Async(thumbnailRef);
            _lastReadKey = key;
            if (content is null)
            {
                _lastReadWasNull = true;
                _lastNullReadAtUtc = nowUtc;
            }
            else
            {
                _lastReadWasNull = false;
                if (force || emittedKeyChanged || !string.Equals(content, _lastSentThumbnail, StringComparison.Ordinal))
                {
                    toSend = content;
                }
            }
        }

        if (toSend is not null)
        {
            _lastSentThumbnail = toSend;
        }
        else if (emittedKeyChanged)
        {
            // Consumer will clear its art on a null thumbnail with a new key.
            _lastSentThumbnail = null;
        }

        _lastEmittedKey = key;
        return toSend;
    }

    private static async Task<string?> ReadThumbnailBase64Async(IRandomAccessStreamReference? thumbnailRef)
    {
        if (thumbnailRef is null) return null;

        try
        {
            using var stream = await thumbnailRef.OpenReadAsync();
            if (stream is null) return null;

            using var netStream = stream.AsStreamForRead();
            using var ms = new MemoryStream();
            await netStream.CopyToAsync(ms);

            if (ms.Length == 0) return null;
            return Convert.ToBase64String(ms.GetBuffer(), 0, (int)ms.Length);
        }
        catch
        {
            return null;
        }
    }

    private static IReadOnlyList<SessionOption> BuildSessionOptions(
        IReadOnlyList<GlobalSystemMediaTransportControlsSession> sessions)
    {
        var list = new List<SessionOption>(sessions.Count);
        var seenIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var session in sessions)
        {
            var id = SafeAppId(session);
            if (string.IsNullOrWhiteSpace(id) || _ignoredAppIds.Contains(id) || !seenIds.Add(id))
            {
                continue;
            }

            list.Add(new SessionOption(id, FormatAppName(id)));
        }

        return list;
    }

    private static string FormatAppName(string appId)
    {
        if (string.IsNullOrWhiteSpace(appId)) return "Unknown";

        var lower = appId.ToLowerInvariant();
        if (lower.Contains("spotify")) return "Spotify";
        if (lower.Contains("youtubemusic") || lower.Contains("youtube music")) return "YouTube Music";
        if (lower.Contains("msedge")) return "Microsoft Edge";
        if (lower.Contains("chrome")) return "Google Chrome";
        if (lower.Contains("firefox") || lower.Contains("308046b0af4a39cb")) return "Firefox";
        if (lower.Contains("thebrowsercompany.arc")) return "Arc";
        if (lower.Contains("brave")) return "Brave";
        if (lower.Contains("opera")) return "Opera";
        if (lower.Contains("vivaldi")) return "Vivaldi";
        if (lower.Contains("vlc")) return "VLC";
        if (lower.Contains("foobar2000")) return "foobar2000";
        if (lower.Contains("musicbee")) return "MusicBee";
        if (lower.Contains("aimp")) return "AIMP";
        if (lower.Contains("applemusic")) return "Apple Music";
        if (lower.Contains("tidal")) return "TIDAL";
        if (lower.Contains("zunemusic") || lower.Contains("mediaplayer")) return "Media Player";

        var name = appId;
        var bangIdx = name.IndexOf('!');
        if (bangIdx >= 0 && bangIdx + 1 < name.Length)
        {
            name = name[(bangIdx + 1)..];
        }

        if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
        {
            name = name[..^4];
        }

        return string.IsNullOrWhiteSpace(name) ? appId : name;
    }

    private static void WriteJsonLine(MediaStatePayload payload)
    {
        var json = JsonSerializer.Serialize(payload, Json.MediaStatePayload);
        Console.Out.WriteLine(json);
        Console.Out.Flush();
    }

    private static async Task ReadCommandsLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            string? line;
            try
            {
                line = await Console.In.ReadLineAsync(ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }

            if (line is null)
            {
                // EOF on stdin (parent exited) -> exit cleanly
                break;
            }

            if (string.IsNullOrWhiteSpace(line))
            {
                continue;
            }

            await HandleCommandLineAsync(line);
        }
    }

    private static async Task HandleCommandLineAsync(string line)
    {
        try
        {
            using var doc = JsonDocument.Parse(line);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return;

            string? cmd = null;
            if (root.TryGetProperty("type", out var typeProp) && typeProp.ValueKind == JsonValueKind.String)
                cmd = typeProp.GetString();
            else if (root.TryGetProperty("command", out var cmdProp) && cmdProp.ValueKind == JsonValueKind.String)
                cmd = cmdProp.GetString();
            else if (root.TryGetProperty("action", out var actProp) && actProp.ValueKind == JsonValueKind.String)
                cmd = actProp.GetString();

            if (string.IsNullOrWhiteSpace(cmd)) return;

            if (string.Equals(cmd, "selectSession", StringComparison.OrdinalIgnoreCase))
            {
                string? sourceAppId = null;
                if (root.TryGetProperty("sourceAppId", out var appProp) && appProp.ValueKind == JsonValueKind.String)
                {
                    sourceAppId = appProp.GetString();
                }

                await Gate.WaitAsync();
                try
                {
                    _selectedSourceAppId = string.IsNullOrWhiteSpace(sourceAppId) ? null : sourceAppId;
                }
                finally
                {
                    Gate.Release();
                }

                await RefreshSessionBindingAndEmitAsync();
                return;
            }

            if (string.Equals(cmd, "setIgnoredApps", StringComparison.OrdinalIgnoreCase))
            {
                var ignored = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                if (root.TryGetProperty("sourceAppIds", out var idsProp) && idsProp.ValueKind == JsonValueKind.Array)
                {
                    foreach (var item in idsProp.EnumerateArray())
                    {
                        if (item.ValueKind != JsonValueKind.String) continue;
                        var id = item.GetString();
                        if (!string.IsNullOrWhiteSpace(id)) ignored.Add(id.Trim());
                    }
                }

                await Gate.WaitAsync();
                try
                {
                    _ignoredAppIds = ignored;
                    if (_selectedSourceAppId is not null && ignored.Contains(_selectedSourceAppId))
                    {
                        _selectedSourceAppId = null;
                    }
                }
                finally
                {
                    Gate.Release();
                }

                await RefreshSessionBindingAndEmitAsync();
                return;
            }

            if (string.Equals(cmd, "refresh", StringComparison.OrdinalIgnoreCase))
            {
                await Gate.WaitAsync();
                try
                {
                    _forceThumbnail = true;
                }
                finally
                {
                    Gate.Release();
                }

                await RefreshSessionBindingAndEmitAsync();
                return;
            }

            GlobalSystemMediaTransportControlsSession? session;
            await Gate.WaitAsync();
            try
            {
                session = _trackedSession;
            }
            finally
            {
                Gate.Release();
            }

            if (session is null) return;

            switch (cmd.ToLowerInvariant())
            {
                case "toggle":
                    await session.TryTogglePlayPauseAsync();
                    break;
                case "play":
                    await session.TryPlayAsync();
                    break;
                case "pause":
                    await session.TryPauseAsync();
                    break;
                case "next":
                    await session.TrySkipNextAsync();
                    break;
                case "prev":
                    await session.TrySkipPreviousAsync();
                    break;
                case "seek":
                    if (root.TryGetProperty("positionMs", out var posProp) && posProp.TryGetInt64(out var posMs))
                    {
                        var clampedMs = Math.Max(0L, posMs);
                        var startTicks = 0L;
                        try
                        {
                            var timeline = session.GetTimelineProperties();
                            if (timeline is not null)
                            {
                                startTicks = timeline.StartTime.Ticks;
                            }
                        }
                        catch
                        {
                            // Default startTicks = 0
                        }

                        var targetTicks = startTicks + TimeSpan.FromMilliseconds(clampedMs).Ticks;
                        await session.TryChangePlaybackPositionAsync(targetTicks);
                    }
                    break;
            }
        }
        catch (Exception ex)
        {
            await Console.Error.WriteLineAsync($"[SmtcBridge] Command error: {ex.Message}");
        }
    }
}
