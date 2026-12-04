sub init()
    m.keyboard = m.top.findNode("keyboard")
    m.results = m.top.findNode("results")
    m.status = m.top.findNode("status")
    m.debounce = m.top.findNode("debounce")
    m.query = ""
    m.generation = 0
    m.top.findNode("heading").text = i18n("nav.search", "Search")
    m.status.text = searchHint()
    screenInit(m.keyboard)
    m.keyboard.observeField("text", "onText")
    m.debounce.observeField("fire", "runSearch")
    m.results.observeField("itemSelected", "onSelected")
end sub

sub onText()
    m.debounce.control = "stop"
    m.debounce.control = "start"
end sub

sub runSearch()
    q = m.keyboard.text.Trim()
    if q = m.query then return
    m.query = q
    if Len(q) < 2
        m.results.content = CreateObject("roSGNode", "ContentNode")
        m.status.text = searchHint()
        return
    end if
    m.generation = m.generation + 1
    m.status.text = i18n("roku.searching", "Searching...")
    apiCall("GET", "/search" + apiQuery([["q", q], ["limit", 40]]), invalid, "onResults", { generation: m.generation })
end sub

sub onResults(event as object)
    res = apiResult(event)
    if res.context = invalid or res.context.generation <> m.generation then return
    if not res.ok
        m.status.text = res.error
        return
    end if
    root = CreateObject("roSGNode", "ContentNode")
    ' Films and shows, music (artists, albums, songs), podcasts, audiobooks, photos, collections, then channels.
    appendItems(root, getOr(res.data, "items", []), false)
    for each ch in getOr(res.data, "channels", [])
        root.appendChild(channelToContent(ch))
    end for
    m.results.content = root
    n = root.getChildCount()
    if n = 0
        m.status.text = i18n("app.search.noResults", "No results")
    else
        m.status.text = i18n("roku.resultCount", "{count} results", { count: n })
    end if
end sub

sub onSelected()
    openFromGrid(m.results.content, m.results.itemSelected)
end sub

function searchHint() as string
    return i18n("roku.searchHint", "Type a title, person, song or channel")
end function

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "right" and m.keyboard.isInFocusChain() and m.results.content <> invalid and m.results.content.getChildCount() > 0
        focusNode(m.results)
        return true
    else if key = "left" and m.results.hasFocus()
        focusNode(m.keyboard)
        return true
    end if
    return false
end function
