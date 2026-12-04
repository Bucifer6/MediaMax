sub init()
    m.rows = m.top.findNode("rows")
    m.backdrop = m.top.findNode("backdrop")
    m.infoTitle = m.top.findNode("infoTitle")
    m.infoMeta = m.top.findNode("infoMeta")
    m.infoText = m.top.findNode("infoText")
    m.empty = m.top.findNode("empty")
    m.top.findNode("heading").text = i18n("nav.discover", "Discover")
    m.top.findNode("hint").text = i18n("roku.discoverHint", "* to search")
    m.rowData = []
    m.quotas = {}
    m.selected = invalid
    m.searching = false
    m.lastQuery = ""
    screenInit(m.rows)
    m.rows.observeField("rowItemFocused", "onFocused")
    m.rows.observeField("rowItemSelected", "onSelected")
    m.top.observeField("params", "onParams")
end sub

sub onParams()
    setLoading(true)
    apiCall("GET", "/discover/sliders", invalid, "onSliders")
    apiCall("GET", "/requests/quota", invalid, "onQuota")
end sub

sub onQuota(event as object)
    res = apiResult(event)
    if res.ok and res.data <> invalid and GetInterface(res.data, "ifAssociativeArray") <> invalid then m.quotas = res.data
end sub

sub onSliders(event as object)
    res = apiResult(event)
    setLoading(false)
    if not res.ok
        showEmpty(requestError(res))
        return
    end if
    sliders = res.data
    if type(sliders) <> "roArray" then sliders = []
    rows = []
    for each s in sliders
        rows.Push({ key: getOr(s, "key", ""), title: getOr(s, "title", ""), results: getOr(s, "results", []) })
    end for
    buildRows(rows)
end sub

sub showEmpty(text as string)
    m.empty.text = text
    m.empty.visible = true
    m.rows.visible = false
end sub

' Discover shows films and series (music and books are requested from the web app).
function isVideoResult(r as object) as boolean
    t = getOr(r, "mediaType", "")
    return t = "movie" or t = "show"
end function

sub buildRows(rows as object)
    root = CreateObject("roSGNode", "ContentNode")
    m.rowData = []
    for each row in rows
        node = CreateObject("roSGNode", "ContentNode")
        node.title = row.title
        results = []
        for each r in row.results
            if isVideoResult(r)
                results.Push(r)
                node.appendChild(resultToContent(r))
            end if
        end for
        if results.Count() > 0
            root.appendChild(node)
            ' Lists that page (trending, popular …) load more as you scroll.
            pages = row.key <> "" and row.key <> "recently-requested" and row.key <> "recently-added" and row.key <> "watchlist" and row.key <> "search"
            m.rowData.Push({ key: row.key, results: results, page: 1, more: pages, loading: false })
        end if
    end for
    if root.getChildCount() = 0
        showEmpty(i18n("app.search.noResults", "No results"))
        return
    end if
    m.empty.visible = false
    m.rows.visible = true
    m.rows.content = root
    focusNode(m.rows)
end sub

function statusText(r as object) as string
    if isNonEmptyString(getOr(r, "availableItemId", "")) then return i18n("status.request.available", "Available")
    st = getOr(r, "requestStatus", "")
    if isNonEmptyString(st) then return i18n("status.request." + st, st)
    return ""
end function

function resultToContent(r as object) as object
    node = CreateObject("roSGNode", "ContentNode")
    poster = getOr(r, "posterUrl", "")
    ' TMDB artwork is absolute; anything else comes from this server.
    image = imageUrl(poster, 300)
    node.title = getOr(r, "title", "")
    node.HDPosterUrl = image
    node.FHDPosterUrl = image
    node.description = getOr(r, "overview", "")
    year = getOr(r, "year", invalid)
    yearText = ""
    if year <> invalid then yearText = toInt(year).ToStr()
    status = statusText(r)
    node.addFields({
        itemId: getOr(r, "availableItemId", ""),
        itemType: "discover",
        channelId: "",
        fullTitle: getOr(r, "title", ""),
        line2: yearText,
        meta: yearText,
        backdrop: imageUrl(getOr(r, "backdropUrl", ""), 1280),
        progress: 0.0,
        played: status <> "",
        playedLabel: status,
        badge: "",
        landscape: false,
        square: false
    })
    return node
end function

sub onFocused()
    sel = m.rows.rowItemFocused
    if sel = invalid or sel.Count() < 2 then return
    row = m.rows.content.getChild(sel[0])
    if row = invalid then return
    c = row.getChild(sel[1])
    if c = invalid then return
    m.infoTitle.text = c.fullTitle
    m.infoMeta.text = joinNonEmpty([c.meta, c.playedLabel], "  ·  ")
    m.infoText.text = c.description
    if c.backdrop <> "" then m.backdrop.uri = c.backdrop
    if sel[1] >= row.getChildCount() - 6 then loadMore(sel[0])
end sub

sub loadMore(rowIndex as integer)
    d = m.rowData[rowIndex]
    if not d.more or d.loading then return
    d.loading = true
    apiCall("GET", "/discover/list/" + urlEncode(d.key) + "?page=" + (d.page + 1).ToStr(), invalid, "onMore", { row: rowIndex, key: d.key })
end sub

sub onMore(event as object)
    res = apiResult(event)
    rowIndex = res.context.row
    if rowIndex >= m.rowData.Count() then return
    d = m.rowData[rowIndex]
    if d.key <> res.context.key then return
    d.loading = false
    if not res.ok
        d.more = false
        return
    end if
    d.page = toInt(getOr(res.data, "page", d.page + 1))
    if d.page >= toInt(getOr(res.data, "totalPages", 0)) then d.more = false
    row = m.rows.content.getChild(rowIndex)
    for each r in getOr(res.data, "results", [])
        if isVideoResult(r)
            d.results.Push(r)
            row.appendChild(resultToContent(r))
        end if
    end for
end sub

sub onSelected()
    sel = m.rows.rowItemSelected
    d = m.rowData[sel[0]]
    if sel[1] >= d.results.Count() then return
    r = d.results[sel[1]]
    m.selected = { row: sel[0], index: sel[1], result: r }
    if isNonEmptyString(getOr(r, "availableItemId", ""))
        navigate("DetailScreen", { itemId: r.availableItemId })
        return
    end if
    labels = []
    m.choiceKeys = []
    message = []
    year = getOr(r, "year", invalid)
    if year <> invalid then message.Push(toInt(year).ToStr())
    overview = getOr(r, "overview", "")
    if isNonEmptyString(overview) then message.Push(overview)
    status = statusText(r)
    quota = quotaFor(getOr(r, "mediaType", ""))
    if status <> ""
        message.Push(status)
    else if quota <> invalid and getOr(quota, "remaining", invalid) <> invalid and toInt(quota.remaining) <= 0
        message.Push(i18n("roku.quotaReached", "You've reached your request limit for now."))
    else
        m.choiceKeys.Push("request")
        labels.Push(i18n("web.discoverCards.request", "Request {title}", { title: getOr(r, "title", "") }))
        if quota <> invalid and getOr(quota, "remaining", invalid) <> invalid
            message.Push(i18n("roku.quotaLeft", "{count} requests left", { count: toInt(quota.remaining) }))
        end if
    end if
    m.choiceKeys.Push("close")
    labels.Push(i18n("player.cancel", "Cancel"))
    dlg = showChoiceDialog(getOr(r, "title", ""), labels, "onChoice")
    dlg.message = message
end sub

function quotaFor(mediaType as string) as dynamic
    q = m.quotas.Lookup(mediaType)
    if q = invalid or GetInterface(q, "ifAssociativeArray") = invalid then return invalid
    if getOr(q, "exempt", false) = true then return invalid
    return q
end function

sub onChoice(event as object)
    i = event.getData()
    closeDialog()
    if i < 0 or i >= m.choiceKeys.Count() or m.choiceKeys[i] <> "request" then return
    r = m.selected.result
    body = { mediaType: r.mediaType, tmdbId: getOr(r, "tmdbId", ""), title: getOr(r, "title", "") }
    if r.mediaType = "show" then body["seasonMode"] = "all"
    apiCall("POST", "/requests", body, "onRequested", m.selected)
end sub

sub onRequested(event as object)
    res = apiResult(event)
    if not res.ok
        showMessage(i18n("roku.requestFailed", "Couldn't request this"), requestError(res))
        return
    end if
    ctx = res.context
    r = ctx.result
    r.requestId = getOr(res.data, "id", "")
    r.requestStatus = getOr(res.data, "status", "pending")
    m.rowData[ctx.row].results[ctx.index] = r
    row = m.rows.content.getChild(ctx.row)
    if row <> invalid then row.replaceChild(resultToContent(r), ctx.index)
    showToast(i18n("roku.requested", "Requested {title}", { title: getOr(r, "title", "") }))
    apiCall("GET", "/requests/quota", invalid, "onQuota")
end sub

' Quota (429 request_limit) and permission (403) errors in words.
function requestError(res as object) as string
    if res.errorCode = "request_limit" or res.status = 429 then return i18n("web.discoverCards.quotaReached", "Quota reached. {message}", { message: res.error })
    if res.status = 403 then return i18n("roku.requestNotAllowed", "Your account can't request titles.")
    return res.error
end function

sub onSearch(event as object)
    button = event.getData()
    text = m.keyboardDialog.text.Trim()
    closeDialog()
    if button <> 0 or text = "" then return
    m.lastQuery = text
    setLoading(true)
    apiCall("GET", "/discover" + apiQuery([["q", text], ["type", "all"]]), invalid, "onSearchResults", { q: text })
end sub

sub onSearchResults(event as object)
    res = apiResult(event)
    setLoading(false)
    if not res.ok
        showToast(requestError(res))
        return
    end if
    results = getOr(res.data, "results", [])
    m.searching = true
    buildRows([{ key: "search", title: i18n("roku.resultsFor", "Results for {q}", { q: res.context.q }), results: results }])
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    ' Back from search results returns to the Discover rows.
    if key = "back" and m.searching = true
        m.searching = false
        onParams()
        return true
    end if
    if key = "options"
        last = ""
        if isNonEmptyString(m.lastQuery) then last = m.lastQuery
        showKeyboard(i18n("nav.search", "Search"), last, false, "onSearch")
        return true
    end if
    return false
end function
