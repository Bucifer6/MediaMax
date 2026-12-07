sub init()
    m.audio = m.top.findNode("audio")
    m.progressTimer = m.top.findNode("progressTimer")
    m.audio.notificationInterval = 1
    m.audio.observeField("state", "onAudioState")
    m.audio.observeField("position", "onAudioPosition")
    m.audio.observeField("duration", "onAudioDuration")
    m.progressTimer.observeField("fire", "onProgressTimer")
    m.queue = []
    m.index = -1
    m.sessionId = ""
    m.generation = 0
    m.lastPositionMs = 0
    m.durationMs = 0
    m.pendingSeekMs = 0
    m.retried = false
    m.started = false
end sub

sub onCommand()
    c = m.top.command
    if c = invalid then return
    action = getOr(c, "action", "")
    if action = "load"
        q = getOr(c, "queue", [])
        if type(q) <> "roArray" or q.Count() = 0 then return
        m.queue = q
        m.top.queue = q
        playIndex(toInt(getOr(c, "index", 0)))
    else if action = "toggle"
        if m.audio.state = "playing" then m.audio.control = "pause" else resumeOrRestart()
    else if action = "pause"
        m.audio.control = "pause"
    else if action = "resume"
        resumeOrRestart()
    else if action = "next"
        if m.index + 1 < m.queue.Count() then playIndex(m.index + 1)
    else if action = "previous"
        if m.lastPositionMs > 5000 or m.index <= 0
            seekTo(0)
        else
            playIndex(m.index - 1)
        end if
    else if action = "jump"
        i = toInt(getOr(c, "index", 0))
        if i >= 0 and i < m.queue.Count() then playIndex(i)
    else if action = "seek"
        seekTo(toInt(getOr(c, "ms", 0)))
    else if action = "skip"
        target = m.lastPositionMs + toInt(getOr(c, "ms", 0))
        if target < 0 then target = 0
        if m.durationMs > 0 and target > m.durationMs - 1000 then target = m.durationMs - 1000
        seekTo(target)
    else if action = "shuffle"
        shuffleRest()
    else if action = "stop"
        stopAll()
    end if
end sub

sub resumeOrRestart()
    if m.audio.state = "paused"
        m.audio.control = "resume"
    else if m.index >= 0 and m.index < m.queue.Count()
        playIndex(m.index)
    end if
end sub

sub seekTo(ms as integer)
    if m.audio.state = "playing" or m.audio.state = "paused" or m.audio.state = "buffering"
        m.audio.seek = ms / 1000
        m.lastPositionMs = ms
        m.top.positionMs = ms
    end if
end sub

' Keep what's playing first, shuffle what comes after it.
sub shuffleRest()
    if m.queue.Count() < 3 then return
    head = []
    rest = []
    for i = 0 to m.queue.Count() - 1
        if i <= m.index then head.Push(m.queue[i]) else rest.Push(m.queue[i])
    end for
    for i = rest.Count() - 1 to 1 step -1
        j = Rnd(i + 1) - 1
        tmp = rest[i]
        rest[i] = rest[j]
        rest[j] = tmp
    end for
    head.Append(rest)
    m.queue = head
    m.top.queue = head
end sub

' ------------------------------------------------------------------ playing an entry

sub playIndex(index as integer)
    if index < 0 or index >= m.queue.Count() then return
    stopSession()
    m.audio.control = "stop"
    m.progressTimer.control = "stop"
    m.generation = m.generation + 1
    m.index = index
    m.retried = false
    m.started = false
    entry = m.queue[index]
    m.top.queueIndex = index
    m.top.current = entry
    m.top.chapters = []
    m.top.active = true
    m.top.state = "loading"
    m.lastPositionMs = toInt(getOr(entry, "startMs", 0))
    m.top.positionMs = m.lastPositionMs
    m.durationMs = 0
    m.top.durationMs = 0
    requestPlayback(entry, m.lastPositionMs, false)
    if getOr(entry, "type", "") = "bookpart" then apiCall("GET", "/items/" + urlEncode(entry.id), invalid, "onPartItem", { generation: m.generation })
end sub

sub requestPlayback(entry as object, startMs as integer, forceTranscode as boolean)
    body = { startMs: startMs, deviceProfile: buildAudioProfile(m.global.deviceProfile) }
    if forceTranscode then body["forceTranscode"] = true
    apiCall("POST", "/playback/" + urlEncode(entry.id), body, "onPlaybackInfo", { generation: m.generation, startMs: startMs })
end sub

sub onPlaybackInfo(event as object)
    res = apiResult(event)
    if res.context = invalid or res.context.generation <> m.generation then return
    if not res.ok
        m.top.error = res.error
        ' Skip what can't play (a deleted file, a feed that's gone) instead of stopping the whole queue.
        if m.index + 1 < m.queue.Count()
            playIndex(m.index + 1)
        else
            m.top.state = "error"
        end if
        return
    end if
    info = res.data
    m.sessionId = getOr(info, "sessionId", "")
    m.durationMs = toInt(getOr(info, "durationMs", 0))
    m.streamStartMs = toInt(getOr(info, "streamStartMs", 0))
    m.top.durationMs = m.durationMs
    content = CreateObject("roSGNode", "ContentNode")
    content.url = absUrl(info.url)
    content.streamFormat = audioFormatFor(info)
    content.title = getOr(info, "title", "")
    startMs = toInt(getOr(info, "startMs", res.context.startMs))
    m.pendingSeekMs = startMs - m.streamStartMs
    if m.pendingSeekMs < 0 then m.pendingSeekMs = 0
    if startMs > 0 then m.lastPositionMs = startMs
    m.audio.content = content
    m.audio.control = "play"
    m.progressTimer.control = "start"
end sub

function audioFormatFor(info as object) as string
    if getOr(info, "isHls", false) = true then return "hls"
    mime = LCase(getOr(info, "mimeType", ""))
    url = LCase(getOr(info, "url", ""))
    if Instr(1, mime, "mpegurl") > 0 or Instr(1, url, ".m3u8") > 0 then return "hls"
    if Instr(1, mime, "flac") > 0 then return "flac"
    if Instr(1, mime, "mp4") > 0 or Instr(1, mime, "m4a") > 0 or Instr(1, mime, "quicktime") > 0 then return "mp4"
    if Instr(1, mime, "aac") > 0 then return "es.aac-adts"
    return "mp3"
end function

' Audiobook parts: embedded chapters (an .m4b), else the book's chapters when the book is this one file.
sub onPartItem(event as object)
    res = apiResult(event)
    if not res.ok or res.context = invalid or res.context.generation <> m.generation then return
    chapters = getOr(res.data, "chapters", [])
    if type(chapters) = "roArray" and chapters.Count() > 0
        m.top.chapters = chapters
    else if isNonEmptyString(getOr(res.data, "parentId", ""))
        apiCall("GET", "/items/" + urlEncode(res.data.parentId), invalid, "onBookItem", { generation: m.generation })
    end if
end sub

sub onBookItem(event as object)
    res = apiResult(event)
    if not res.ok or res.context = invalid or res.context.generation <> m.generation then return
    chapters = getOr(res.data, "chapters", [])
    if type(chapters) = "roArray" and chapters.Count() > 0 and toInt(getOr(res.data, "childCount", 1)) <= 1 then m.top.chapters = chapters
end sub

' ------------------------------------------------------------------ state & progress

sub onAudioState()
    state = m.audio.state
    if state = "playing"
        if not m.started
            m.started = true
            if m.pendingSeekMs > 1000 then m.audio.seek = m.pendingSeekMs / 1000
            m.pendingSeekMs = 0
        end if
        m.top.state = "playing"
        report("playing")
    else if state = "paused"
        m.top.state = "paused"
        report("paused")
    else if state = "buffering"
        m.top.state = "buffering"
    else if state = "finished"
        if m.durationMs > 0 then m.lastPositionMs = m.durationMs
        if m.index + 1 < m.queue.Count()
            playIndex(m.index + 1)
        else
            stopSession()
            m.progressTimer.control = "stop"
            m.top.state = "stopped"
        end if
    else if state = "error"
        if not m.retried and m.index >= 0
            ' The Roku couldn't play the file as it is: once more, transcoded, from the same spot.
            m.retried = true
            m.started = false
            stopSession()
            requestPlayback(m.queue[m.index], m.lastPositionMs, true)
        else
            m.top.error = m.audio.errorMsg
            if m.index + 1 < m.queue.Count() then playIndex(m.index + 1) else m.top.state = "error"
        end if
    end if
end sub

sub onAudioPosition()
    if not m.started then return
    base = 0
    if m.streamStartMs <> invalid then base = m.streamStartMs
    p = base + Int(m.audio.position * 1000)
    if p > 0
        m.lastPositionMs = p
        m.top.positionMs = p
    end if
end sub

sub onAudioDuration()
    d = Int(m.audio.duration * 1000)
    if d > 0 and m.durationMs = 0
        m.durationMs = d
        m.top.durationMs = d
    end if
end sub

sub onProgressTimer()
    s = m.audio.state
    if s = "playing" or s = "buffering"
        report("playing")
    else if s = "paused"
        report("paused")
    end if
end sub

sub report(state as string)
    if m.sessionId = "" or m.index < 0 then return
    body = { positionMs: m.lastPositionMs, state: state, sessionId: m.sessionId, itemId: m.queue[m.index].id }
    if m.durationMs > 0 then body["durationMs"] = m.durationMs
    apiCall("POST", "/playback/sessions/" + urlEncode(m.sessionId) + "/progress", body, "onProgressAck", { sessionId: m.sessionId })
end sub

sub onProgressAck(event as object)
    res = apiResult(event)
    if res.context = invalid or res.context.sessionId <> m.sessionId then return
    ' The server dropped the session (an admin stopped it, or it was replaced): stop here too.
    if res.ok and res.data <> invalid and res.data.ok = false
        m.sessionId = ""
        stopAll()
    end if
end sub

' Final "stopped" report, then end the session (frees a transcode).
sub stopSession()
    if m.sessionId = "" then return
    id = urlEncode(m.sessionId)
    body = { positionMs: m.lastPositionMs, state: "stopped", sessionId: m.sessionId }
    if m.index >= 0 and m.index < m.queue.Count() then body["itemId"] = m.queue[m.index].id
    if m.durationMs > 0 then body["durationMs"] = m.durationMs
    scene = m.top.getScene()
    if scene = invalid then scene = m.global.scene
    scene.backgroundRequest = {
        method: "POST", path: "/playback/sessions/" + id + "/progress", body: body,
        followUp: { method: "DELETE", path: "/playback/sessions/" + id, body: {} }
    }
    m.sessionId = ""
end sub

sub stopAll()
    m.generation = m.generation + 1
    m.progressTimer.control = "stop"
    m.audio.control = "stop"
    stopSession()
    apiCancelAll()
    m.top.state = "stopped"
    m.top.active = false
end sub
