' A programme's actions, shared by the guide and the channel list: watch live, watch from the start (catch-up on an
' archived channel), record / cancel the recording, record the series (POST /dvr/rules). Screens that include this
' file define `sub onDvrChanged(context as object)`, called after a recording was scheduled or cancelled.

' DVR needs the server feature and the account's permission.
function canRecord() as boolean
    if getOr(m.global.features, "dvr", false) <> true then return false
    user = m.global.user
    return getOr(user, "allowDvr", false) = true or getOr(user, "isAdmin", false) = true
end function

' Catch-up for a programme that already started, on a channel with an archive that still reaches back to it.
function canCatchUp(channel as object, prog as object) as boolean
    if getOr(channel, "hasArchive", false) <> true then return false
    st = isoToSeconds(getOr(prog, "start", ""))
    now = nowSeconds()
    days = toInt(getOr(channel, "archiveDays", 0))
    if days <= 0 then days = 1
    return st > 0 and st < now and st >= now - days * 86400
end function

' "Tue 12 Mar  21:00 - 22:30"
function programTimeText(prog as object) as string
    st = getOr(prog, "start", "")
    if not isNonEmptyString(st) then return ""
    dt = CreateObject("roDateTime")
    dt.FromISO8601String(st)
    dt.ToLocalTime()
    return dt.AsDateString("short-month-short-weekday") + "  " + isoToLocalTime(st) + " - " + isoToLocalTime(getOr(prog, "end", ""))
end function

' Dialog with what can be done with `prog` on `channel` (`extra`: more actions first, e.g. [{ key, label }]).
sub showProgramActions(channel as object, prog as dynamic, extra = [] as object)
    m.dvrChannel = channel
    m.dvrProg = prog
    m.dvrActions = []
    labels = []
    for each e in extra
        m.dvrActions.Push(e.key)
        labels.Push(e.label)
    end for
    now = nowSeconds()
    st = 0
    en = 0
    if prog <> invalid
        st = isoToSeconds(getOr(prog, "start", ""))
        en = isoToSeconds(getOr(prog, "end", ""))
    end if
    airing = prog = invalid or (st <= now and en > now)
    if airing
        m.dvrActions.Push("live")
        labels.Push(i18n("web.dvr.watchLive", "Watch live"))
    end if
    if prog <> invalid and canCatchUp(channel, prog)
        m.dvrActions.Push("catchup")
        if airing then labels.Push(i18n("web.livePlayer.startOver", "Start over")) else labels.Push(i18n("common.play", "Play"))
    end if
    if prog <> invalid and canRecord() and en > now
        if isNonEmptyString(getOr(prog, "recordingId", ""))
            m.dvrActions.Push("cancel")
            labels.Push(i18n("web.dvr.cancelRecording", "Cancel recording"))
        else
            m.dvrActions.Push("record")
            labels.Push(i18n("web.livePlayer.record", "Record"))
        end if
        m.dvrActions.Push("series")
        labels.Push(i18n("web.programModal.recordSeries", "Record series"))
    end if
    if m.dvrActions.Count() = 0 then return
    title = getOr(channel, "name", "")
    if prog <> invalid then title = getOr(prog, "title", title)
    dlg = showChoiceDialog(title, labels, "onProgramAction")
    if prog <> invalid
        lines = [joinNonEmpty([getOr(channel, "name", ""), programTimeText(prog)], "  ·  ")]
        desc = getOr(prog, "description", "")
        if isNonEmptyString(desc) then lines.Push(desc)
        dlg.message = lines
    end if
end sub

sub onProgramAction(event as object)
    i = event.getData()
    closeDialog()
    if i < 0 or i >= m.dvrActions.Count() then return
    act = m.dvrActions[i]
    ch = m.dvrChannel
    prog = m.dvrProg
    if act = "live"
        navigate("PlayerScreen", { channelId: getOr(ch, "id", ""), title: getOr(ch, "name", "") })
    else if act = "catchup"
        ' ("end" is a BrightScript keyword: read it by name.)
        minutes = Int((isoToSeconds(getOr(prog, "end", "")) - isoToSeconds(getOr(prog, "start", "")) + 59) / 60)
        navigate("PlayerScreen", { channelId: getOr(ch, "id", ""), title: getOr(prog, "title", ""), catchupStart: getOr(prog, "start", ""), catchupDurationMin: minutes })
    else if act = "record"
        body = { channelId: getOr(ch, "id", ""), programId: getOr(prog, "id", ""), title: getOr(prog, "title", ""), start: getOr(prog, "start", "") }
        body["end"] = getOr(prog, "end", "")
        apiCall("POST", "/dvr/recordings", body, "onDvrResult", { action: "record", programId: getOr(prog, "id", "") })
    else if act = "cancel"
        apiCall("DELETE", "/dvr/recordings/" + urlEncode(getOr(prog, "recordingId", "")), invalid, "onDvrResult", { action: "cancel", programId: getOr(prog, "id", "") })
    else if act = "series"
        body = { titleMatch: getOr(prog, "title", ""), channelId: getOr(ch, "id", ""), newOnly: false }
        apiCall("POST", "/dvr/rules", body, "onDvrResult", { action: "series", programId: getOr(prog, "id", "") })
    else
        onProgramExtraAction(act)
    end if
end sub

sub onDvrResult(event as object)
    res = apiResult(event)
    if not res.ok
        showToast(res.error)
        return
    end if
    ctx = res.context
    if ctx.action = "record"
        showToast(i18n("roku.recordingScheduled", "Recording scheduled"))
        ctx.recordingId = getOr(res.data, "id", "")
    else if ctx.action = "cancel"
        showToast(i18n("roku.recordingCancelled", "Recording cancelled"))
        ctx.recordingId = ""
    else
        showToast(i18n("roku.seriesScheduled", "Recording the series"))
    end if
    onDvrChanged(ctx)
end sub
