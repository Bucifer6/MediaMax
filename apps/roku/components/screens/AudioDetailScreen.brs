sub init()
    m.backdrop = m.top.findNode("backdrop")
    m.art = m.top.findNode("art")
    m.kind = m.top.findNode("kind")
    m.titleLabel = m.top.findNode("title")
    m.subtitle = m.top.findNode("subtitle")
    m.overview = m.top.findNode("overview")
    m.actions = m.top.findNode("actions")
    m.empty = m.top.findNode("empty")
    m.list = m.top.findNode("list")
    m.grid = m.top.findNode("grid")
    m.item = invalid
    m.children = []
    m.albums = CreateObject("roSGNode", "ContentNode")
    m.actionKeys = []
    m.resumeItem = invalid
    screenInit(m.actions)
    m.actions.observeField("buttonSelected", "onAction")
    m.list.observeField("itemSelected", "onListSelected")
    m.grid.observeField("itemSelected", "onGridSelected")
    m.top.observeField("params", "onParams")
    m.top.observeField("resumed", "onResumed")
end sub

sub onParams()
    setLoading(true)
    apiCall("GET", "/items/" + urlEncode(getOr(m.top.params, "itemId", "")), invalid, "onItem")
end sub

' Back from Now Playing: positions and played marks may have moved on.
sub onResumed()
    if m.item <> invalid then loadChildren()
end sub

function detailType() as string
    if m.item = invalid then return ""
    return getOr(m.item, "type", "")
end function

sub onItem(event as object)
    res = apiResult(event)
    setLoading(false)
    if not res.ok or res.data = invalid
        showMessage(i18n("roku.error", "Error"), res.error)
        return
    end if
    m.item = res.data
    t = detailType()
    kinds = {
        album: i18n("roku.album", "Album"),
        artist: i18n("roku.artist", "Artist"),
        podcast: i18n("roku.podcast", "Podcast"),
        audiobook: i18n("roku.audiobook", "Audiobook")
    }
    m.kind.text = UCase(getOr(kinds, t, ""))
    m.titleLabel.text = itemTitle(m.item)
    art = imageUrl(getOr(m.item, "posterUrl", invalid), 600)
    m.art.uri = art
    backdrop = imageUrl(getOr(m.item, "backdropUrl", invalid), 1280)
    if backdrop = "" then backdrop = art
    m.backdrop.uri = backdrop
    year = getOr(m.item, "year", invalid)
    yearText = ""
    if year <> invalid then yearText = toInt(year).ToStr()
    m.subtitle.text = joinNonEmpty([getOr(m.item, "parentTitle", ""), yearText, genreText(m.item)], "  ·  ")
    m.overview.text = getOr(m.item, "overview", "")
    loadChildren()
    if t = "audiobook" or t = "podcast"
        apiCall("GET", "/items/" + urlEncode(m.item.id) + "/next", invalid, "onNext")
    end if
end sub

function genreText(item as object) as string
    g = getOr(item, "genres", [])
    if type(g) = "roArray" and g.Count() > 0 then return g[0]
    return ""
end function

sub loadChildren()
    t = detailType()
    if t = "artist"
        q = apiQuery([["parentId", m.item.id], ["type", "album"], ["sort", "year"], ["order", "desc"], ["limit", 200]])
        apiCall("GET", "/items" + q, invalid, "onAlbums")
    else
        q = ""
        if t = "podcast" then q = "?sort=releaseDate&order=desc&limit=500"
        apiCall("GET", "/items/" + urlEncode(m.item.id) + "/children" + q, invalid, "onChildren")
    end if
end sub

sub onAlbums(event as object)
    res = apiResult(event)
    if not res.ok then return
    page = sourcePage(res.data)
    m.albums = CreateObject("roSGNode", "ContentNode")
    appendItems(m.albums, page.items, false)
    m.grid.content = m.albums
    m.grid.visible = m.albums.getChildCount() > 0
    m.list.visible = false
    showEmpty(m.albums.getChildCount() = 0)
    buildActions()
end sub

sub onChildren(event as object)
    res = apiResult(event)
    if not res.ok then return
    page = sourcePage(res.data)
    m.children = []
    for each c in page.items
        if isAudioType(getOr(c, "type", "")) then m.children.Push(c)
    end for
    focused = m.list.itemFocused
    root = CreateObject("roSGNode", "ContentNode")
    for i = 0 to m.children.Count() - 1
        n = root.createChild("ContentNode")
        n.title = rowText(m.children[i], i)
    end for
    m.list.content = root
    if focused > 0 and focused < root.getChildCount() then m.list.jumpToItem = focused
    m.list.visible = root.getChildCount() > 0
    m.grid.visible = false
    showEmpty(root.getChildCount() = 0)
    buildActions()
end sub

sub showEmpty(on as boolean)
    m.empty.text = i18n("roku.nothingHere", "Nothing here yet.")
    m.empty.visible = on
end sub

' "3.  Song title  ·  Featured artist      3:45" / podcast: "✓  Episode  ·  12 Mar  ·  45 min"
function rowText(c as object, i as integer) as string
    t = getOr(c, "type", "")
    ud = getOr(c, "userData", {})
    played = getOr(ud, "played", false) = true
    lead = (i + 1).ToStr() + ".  "
    if t = "track"
        idx = getOr(c, "index", invalid)
        if idx <> invalid then lead = toInt(idx).ToStr() + ".  "
        artist = ""
        a = trackArtist(c)
        if a <> getOr(m.item, "parentTitle", "") then artist = a
        return lead + joinNonEmpty([itemTitle(c), artist, msToClock(getOr(c, "durationMs", 0))], "  ·  ")
    end if
    if played
        lead = "✓  "
    else if toInt(getOr(ud, "positionMs", 0)) > 0
        lead = "◐  "
    end if
    date = ""
    rd = getOr(c, "releaseDate", "")
    if isNonEmptyString(rd) then date = Left(rd, 10)
    return lead + joinNonEmpty([itemTitle(c), date, msToRuntime(getOr(c, "durationMs", 0))], "  ·  ")
end function

sub onNext(event as object)
    res = apiResult(event)
    if not res.ok or res.data = invalid or GetInterface(res.data, "ifAssociativeArray") = invalid then return
    if toInt(getOr(getOr(res.data, "userData", {}), "positionMs", 0)) > 0
        m.resumeItem = res.data
        m.actionKeys = []
        buildActions()
    end if
end sub

sub buildActions()
    t = detailType()
    keys = []
    labels = []
    if m.resumeItem <> invalid
        keys.Push("resume")
        labels.Push(i18n("common.resume", "Resume"))
    end if
    if t = "artist" or m.children.Count() > 0
        keys.Push("play")
        if m.resumeItem <> invalid then labels.Push(i18n("app.common.playFromStart", "Play from start")) else labels.Push(i18n("common.play", "Play"))
        if t = "artist" or t = "album"
            keys.Push("shuffle")
            labels.Push(i18n("item.shuffle", "Shuffle"))
        end if
    end if
    if t = "podcast" and m.children.Count() > 0
        ' Play / Play from start of a podcast means its newest episode.
        labels[keys.Count() - 1] = i18n("web.podcasts.playLatest", "Play latest")
    end if
    favorite = getOr(getOr(m.item, "userData", {}), "favorite", false) = true
    keys.Push("favorite")
    if favorite then labels.Push(i18n("roku.unfavourite", "Remove favourite")) else labels.Push(i18n("item.favourite", "Favourite"))
    if keys.Count() = m.actionKeys.Count() and keys.Join(",") = m.actionKeys.Join(",") then return
    m.actionKeys = keys
    m.actions.buttons = labels
end sub

sub onAction()
    doAction(m.actions.buttonSelected)
end sub

sub doAction(i as integer)
    if i < 0 or i >= m.actionKeys.Count() then return
    act = m.actionKeys[i]
    t = detailType()
    if act = "resume" and m.resumeItem <> invalid
        playFromId(getOr(m.resumeItem, "id", ""), true)
    else if act = "play" or act = "shuffle"
        if t = "artist"
            q = apiQuery([["ancestorId", m.item.id], ["type", "track"], ["sort", "year"], ["limit", 500]])
            apiCall("GET", "/items" + q, invalid, "onArtistTracks", { shuffle: act = "shuffle" })
        else
            playChildren(0, act = "shuffle", false)
        end if
    else if act = "favorite"
        on = not (getOr(getOr(m.item, "userData", {}), "favorite", false) = true)
        method = "DELETE"
        if on then method = "POST"
        apiCall(method, "/items/" + urlEncode(m.item.id) + "/favorite", invalid, "onFavorite", { on: on })
    end if
end sub

sub onFavorite(event as object)
    res = apiResult(event)
    if not res.ok
        showToast(res.error)
        return
    end if
    ud = getOr(m.item, "userData", {})
    ud.favorite = res.context.on
    m.item.userData = ud
    m.actionKeys = []
    buildActions()
end sub

sub onArtistTracks(event as object)
    res = apiResult(event)
    if not res.ok
        showToast(res.error)
        return
    end if
    queue = []
    for each it in sourcePage(res.data).items
        queue.Push(itemToQueueEntry(it))
    end for
    if res.context.shuffle then shuffleQueue(queue)
    if queue.Count() > 0 then playAudio(queue, 0)
end sub

' Play the list from `index`; a podcast plays just that episode (its queue is newest-first, so "next" would go back in
' time). Songs start at the top; episodes and parts resume unless `fromStart`.
sub playChildren(index as integer, shuffle as boolean, resume as boolean)
    if m.children.Count() = 0 then return
    t = detailType()
    queue = []
    start = index
    if t = "podcast"
        e = itemToQueueEntry(m.children[index])
        if not resume then e.startMs = 0
        queue.Push(e)
        start = 0
    else
        for i = 0 to m.children.Count() - 1
            e = itemToQueueEntry(m.children[i])
            if e.art = "" then e.art = imageUrl(getOr(m.item, "posterUrl", invalid), 600)
            if not (resume and i = index) then e.startMs = 0
            queue.Push(e)
        end for
        if shuffle
            shuffleQueue(queue)
            start = 0
        end if
    end if
    playAudio(queue, start)
end sub

sub playFromId(id as string, resume as boolean)
    for i = 0 to m.children.Count() - 1
        if getOr(m.children[i], "id", "") = id
            playChildren(i, false, resume)
            return
        end if
    end for
end sub

sub shuffleQueue(a as object)
    for i = a.Count() - 1 to 1 step -1
        j = Rnd(i + 1) - 1
        t = a[i]
        a[i] = a[j]
        a[j] = t
    end for
end sub

sub onListSelected()
    i = m.list.itemSelected
    if i < 0 or i >= m.children.Count() then return
    ' Episodes and parts pick up where you left off; songs play from the top.
    playChildren(i, false, detailType() <> "album")
end sub

sub onGridSelected()
    c = m.albums.getChild(m.grid.itemSelected)
    if c <> invalid then openContent(c)
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "down" and m.actions.isInFocusChain()
        if m.list.visible
            focusNode(m.list)
            return true
        else if m.grid.visible
            focusNode(m.grid)
            return true
        end if
    else if key = "up" and (m.list.hasFocus() or m.grid.hasFocus())
        focusNode(m.actions)
        return true
    else if key = "play" and m.actions.isInFocusChain()
        doAction(0)
        return true
    end if
    return false
end function
