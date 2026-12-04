sub init()
    m.sections = m.top.findNode("sections")
    m.list = m.top.findNode("list")
    m.empty = m.top.findNode("empty")
    m.top.findNode("heading").text = i18n("nav.recordings", "Recordings")
    m.sectionKeys = ["completed", "scheduled", "rules"]
    root = CreateObject("roSGNode", "ContentNode")
    for each label in [i18n("web.dvr.recorded", "Recorded"), i18n("roku.scheduled", "Scheduled"), i18n("roku.seriesRules", "Series")]
        n = root.createChild("ContentNode")
        n.title = label
    end for
    m.sections.content = root
    m.section = -1
    m.rows = []
    m.generation = 0
    screenInit(m.sections)
    m.sections.observeField("itemFocused", "onSectionFocused")
    m.sections.observeField("itemSelected", "onSectionSelected")
    m.list.observeField("itemSelected", "onRowSelected")
    m.top.observeField("params", "onParams")
    m.top.observeField("resumed", "onResumed")
end sub

sub onParams()
    openSection(0)
end sub

sub onResumed()
    if m.section >= 0 then openSection(m.section)
end sub

sub onSectionFocused()
    i = m.sections.itemFocused
    if i >= 0 and i <> m.section then openSection(i)
end sub

sub onSectionSelected()
    if m.rows.Count() > 0 then focusNode(m.list)
end sub

sub openSection(i as integer)
    m.section = i
    m.generation = m.generation + 1
    key = m.sectionKeys[i]
    if key = "rules"
        apiCall("GET", "/dvr/rules", invalid, "onLoaded", { generation: m.generation })
    else
        ' Scheduled covers what's recording right now too.
        apiCall("GET", "/dvr/recordings", invalid, "onLoaded", { generation: m.generation })
    end if
end sub

sub onLoaded(event as object)
    res = apiResult(event)
    if res.context = invalid or res.context.generation <> m.generation then return
    m.rows = []
    if not res.ok
        showRows([], res.error)
        return
    end if
    data = res.data
    if type(data) <> "roArray" then data = []
    key = m.sectionKeys[m.section]
    labels = []
    if key = "rules"
        for each r in data
            m.rows.Push(r)
            channel = i18n("web.guide.allChannels", "All channels")
            if isNonEmptyString(getOr(r, "channelId", "")) then channel = i18n("roku.oneChannel", "One channel")
            labels.Push(joinNonEmpty([getOr(r, "titleMatch", ""), channel], "  ·  "))
        end for
    else
        for each r in data
            st = getOr(r, "status", "")
            wanted = (key = "completed" and (st = "completed" or st = "failed")) or (key = "scheduled" and (st = "scheduled" or st = "recording"))
            if wanted
                m.rows.Push(r)
                mark = ""
                if st = "recording" then mark = "● "
                if st = "failed" then mark = "! "
                labels.Push(mark + joinNonEmpty([getOr(r, "title", ""), getOr(r, "channelName", ""), programTimeText(r)], "  ·  "))
            end if
        end for
    end if
    showRows(labels, i18n("roku.nothingHere", "Nothing here yet."))
end sub

sub showRows(labels as object, emptyText as string)
    root = CreateObject("roSGNode", "ContentNode")
    for each l in labels
        n = root.createChild("ContentNode")
        n.title = l
    end for
    m.list.content = root
    m.empty.text = emptyText
    m.empty.visible = labels.Count() = 0
    m.list.visible = labels.Count() > 0
    if labels.Count() = 0 and m.list.hasFocus() then focusNode(m.sections)
end sub

sub onRowSelected()
    i = m.list.itemSelected
    if i < 0 or i >= m.rows.Count() then return
    m.selected = m.rows[i]
    key = m.sectionKeys[m.section]
    m.rowActions = []
    labels = []
    if key = "completed"
        if getOr(m.selected, "status", "") = "completed" and isNonEmptyString(getOr(m.selected, "itemId", ""))
            m.rowActions.Push("play")
            labels.Push(i18n("common.play", "Play"))
        end if
        m.rowActions.Push("delete")
        labels.Push(i18n("item.delete", "Delete"))
    else if key = "scheduled"
        if getOr(m.selected, "status", "") = "recording"
            m.rowActions.Push("live")
            labels.Push(i18n("web.dvr.watchLive", "Watch live"))
        end if
        m.rowActions.Push("delete")
        labels.Push(i18n("web.dvr.cancelRecording", "Cancel recording"))
    else
        m.rowActions.Push("delete")
        labels.Push(i18n("item.delete", "Delete"))
    end if
    title = getOr(m.selected, "title", getOr(m.selected, "titleMatch", ""))
    dlg = showChoiceDialog(title, labels, "onRowAction")
    desc = getOr(m.selected, "description", "")
    if isNonEmptyString(desc) then dlg.message = [desc]
    err = getOr(m.selected, "error", "")
    if isNonEmptyString(err) then dlg.message = [err]
end sub

sub onRowAction(event as object)
    i = event.getData()
    closeDialog()
    if i < 0 or i >= m.rowActions.Count() then return
    act = m.rowActions[i]
    r = m.selected
    if act = "play"
        navigate("PlayerScreen", { itemId: r.itemId, title: getOr(r, "title", "") })
    else if act = "live"
        navigate("PlayerScreen", { channelId: getOr(r, "channelId", "") })
    else if act = "delete"
        path = "/dvr/recordings/"
        if m.sectionKeys[m.section] = "rules" then path = "/dvr/rules/"
        apiCall("DELETE", path + urlEncode(getOr(r, "id", "")), invalid, "onDeleted")
    end if
end sub

sub onDeleted(event as object)
    res = apiResult(event)
    if not res.ok
        showToast(res.error)
        return
    end if
    openSection(m.section)
end sub

sub onDvrChanged(context as object)
end sub

sub onProgramExtraAction(action as string)
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "right" and m.sections.hasFocus() and m.rows.Count() > 0
        focusNode(m.list)
        return true
    else if key = "left" and m.list.hasFocus()
        focusNode(m.sections)
        return true
    end if
    return false
end function
