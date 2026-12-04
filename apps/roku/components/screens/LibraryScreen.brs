sub init()
    m.libs = m.top.findNode("libs")
    m.grid = m.top.findNode("grid")
    m.libTitle = m.top.findNode("libTitle")
    m.sortLabel = m.top.findNode("sortLabel")
    m.empty = m.top.findNode("empty")
    m.top.findNode("heading").text = i18n("nav.libraries", "Libraries")
    m.entries = []
    m.pageSize = 60
    m.sorts = [
        { key: "title", order: "asc", label: i18n("roku.sortAz", "A-Z") },
        { key: "addedAt", order: "desc", label: i18n("home.row.recent", "Recently added") },
        { key: "releaseDate", order: "desc", label: i18n("web.library.releaseDate", "Release date") },
        { key: "rating", order: "desc", label: i18n("roulette.rating", "Rating") }
    ]
    m.musicViews = [
        { type: "album", label: i18n("web.library.albums", "Albums") },
        { type: "artist", label: i18n("web.playRules.artists", "Artists") },
        { type: "track", label: i18n("web.search.songs", "Songs") }
    ]
    m.sortIndex = 0
    m.musicView = 0
    m.current = invalid
    m.currentIndex = -1
    m.generation = 0
    m.shape = ""
    resetPaging()

    screenInit(m.libs)
    m.libs.observeField("itemSelected", "onLibSelected")
    m.libs.observeField("itemFocused", "onLibFocused")
    m.grid.observeField("itemFocused", "onGridFocused")
    m.grid.observeField("itemSelected", "onGridSelected")
    m.top.observeField("params", "onParams")
end sub

sub resetPaging()
    m.total = -1
    m.loaded = 0
    m.loading = false
    m.gridContent = CreateObject("roSGNode", "ContentNode")
    m.grid.content = m.gridContent
end sub

sub onParams()
    setLoading(true)
    apiCall("GET", "/libraries", invalid, "onLibraries")
end sub

' What a library lists: its top-level items (music: the chosen view).
function itemTypeFor(libType as string) as string
    if libType = "movies" or libType = "iptv-movies" then return "movie"
    if libType = "shows" or libType = "iptv-shows" then return "show"
    if libType = "videos" then return "video"
    if libType = "music" then return m.musicViews[m.musicView].type
    if libType = "photos" then return "photo"
    if libType = "podcasts" then return "podcast"
    if libType = "audiobooks" then return "audiobook"
    return ""
end function

sub onLibraries(event as object)
    res = apiResult(event)
    setLoading(false)
    m.entries = [
        { kind: "watchlist", name: i18n("nav.myList", "My List") },
        { kind: "collections", name: i18n("nav.collections", "Collections") },
        { kind: "playlists", name: i18n("nav.playlists", "Playlists") }
    ]
    if res.ok and type(res.data) = "roArray"
        for each lib in res.data
            if itemTypeFor(getOr(lib, "type", "")) <> ""
                m.entries.Push({ kind: "items", name: getOr(lib, "name", ""), lib: lib })
            end if
        end for
    else if not res.ok
        showToast(res.error)
    end if
    root = CreateObject("roSGNode", "ContentNode")
    for each e in m.entries
        n = root.createChild("ContentNode")
        n.title = e.name
    end for
    m.libs.content = root
    wanted = getOr(m.top.params, "libraryId", "")
    index = 3
    if index >= m.entries.Count() then index = 0
    for i = 0 to m.entries.Count() - 1
        if m.entries[i].kind = "items" and m.entries[i].lib.id = wanted then index = i
    end for
    m.libs.jumpToItem = index
    openEntry(index)
    if wanted <> "" then focusNode(m.grid) else focusNode(m.libs)
end sub

sub onLibFocused()
    ' Opening on focus keeps browsing quick; selection moves into the grid.
    i = m.libs.itemFocused
    if i >= 0 and i < m.entries.Count() and i <> m.currentIndex then openEntry(i)
end sub

sub onLibSelected()
    if m.gridContent.getChildCount() > 0 then focusNode(m.grid)
end sub

sub openEntry(index as integer)
    if index < 0 or index >= m.entries.Count() then return
    m.current = m.entries[index]
    m.currentIndex = index
    m.libTitle.text = m.current.name
    updateSortLabel()
    m.generation = m.generation + 1
    m.shape = ""
    resetPaging()
    m.empty.visible = false
    loadPage()
end sub

function currentLibType() as string
    if m.current = invalid or m.current.kind <> "items" then return ""
    return getOr(m.current.lib, "type", "")
end function

sub updateSortLabel()
    if m.current = invalid or m.current.kind <> "items"
        m.sortLabel.text = ""
        return
    end if
    parts = []
    if currentLibType() = "music" then parts.Push(m.musicViews[m.musicView].label)
    parts.Push(m.sorts[m.sortIndex].label)
    m.sortLabel.text = joinNonEmpty(parts, "  ·  ") + "   " + i18n("roku.pressOptions", "(* for options)")
end sub

function currentSource() as object
    if m.current.kind <> "items" then return { kind: m.current.kind }
    s = m.sorts[m.sortIndex]
    return { kind: "items", libraryId: m.current.lib.id, type: itemTypeFor(currentLibType()), sort: s.key, order: s.order }
end function

sub loadPage()
    if m.loading or m.current = invalid then return
    if m.total >= 0 and m.loaded >= m.total then return
    m.loading = true
    apiCall("GET", sourcePath(currentSource(), m.loaded, m.pageSize), invalid, "onPage", { generation: m.generation })
end sub

sub onPage(event as object)
    res = apiResult(event)
    m.loading = false
    ' A newer library / sort was opened meanwhile.
    if res.context = invalid or res.context.generation <> m.generation then return
    if not res.ok
        showToast(i18n("roku.libraryError", "Couldn't load the library: {error}", { error: res.error }))
        return
    end if
    page = sourcePage(res.data)
    m.total = page.total
    if m.shape = "" and page.items.Count() > 0
        m.shape = shapeFor(getOr(page.items[0], "type", ""))
        if m.current.kind = "playlists" then m.shape = "square"
        shapeGrid(m.grid, m.shape, 1330)
    end if
    appendItems(m.gridContent, page.items, m.shape = "landscape")
    m.loaded = m.loaded + page.items.Count()
    if page.items.Count() = 0 then m.total = m.loaded
    if m.loaded = 0
        m.empty.text = i18n("roku.nothingHere", "Nothing here yet.")
        m.empty.visible = true
    end if
end sub

sub onGridFocused()
    ' Prefetch the next page two rows before the end.
    if m.grid.itemFocused >= m.loaded - 14 then loadPage()
end sub

sub onGridSelected()
    openFromGrid(m.gridContent, m.grid.itemSelected)
end sub

' * : sort, and in a music library the view.
sub showOptions()
    if m.current = invalid or m.current.kind <> "items" then return
    m.optionActions = []
    labels = []
    if currentLibType() = "music"
        for i = 0 to m.musicViews.Count() - 1
            m.optionActions.Push({ view: i })
            labels.Push(i18n("roku.show", "Show: {what}", { what: m.musicViews[i].label }))
        end for
    end if
    for i = 0 to m.sorts.Count() - 1
        m.optionActions.Push({ sort: i })
        labels.Push(i18n("roku.sortBy", "Sort: {what}", { what: m.sorts[i].label }))
    end for
    showChoiceDialog(m.current.name, labels, "onOption")
end sub

sub onOption(event as object)
    i = event.getData()
    closeDialog()
    if i < 0 or i >= m.optionActions.Count() then return
    o = m.optionActions[i]
    if o.DoesExist("view") then m.musicView = o.view
    if o.DoesExist("sort") then m.sortIndex = o.sort
    openEntry(m.libs.itemFocused)
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "right" and m.libs.hasFocus() and m.gridContent.getChildCount() > 0
        focusNode(m.grid)
        return true
    else if key = "left" and m.grid.hasFocus()
        focusNode(m.libs)
        return true
    else if key = "options"
        showOptions()
        return true
    end if
    return false
end function
