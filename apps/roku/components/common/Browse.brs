' Paged item grids (LibraryScreen, BrowseScreen): where a list comes from, how its cards are shaped, and what playing
' the whole list means. A source is an AA:
'   { kind: "items", libraryId, type, sort, order }      GET /items (paged)
'   { kind: "children", id }                             GET /items/:id/children (collection, playlist, album …)
'   { kind: "watchlist" }                                GET /watchlist (My List)
'   { kind: "collections" } · { kind: "playlists" }      GET /collections · GET /playlists (one page)
'   { kind: "similar", id } · { kind: "extras", id }     GET /items/:id/similar · /items/:id/extras (one page)

function sourcePath(src as object, offset as integer, limit as integer) as string
    k = getOr(src, "kind", "items")
    if k = "children"
        return "/items/" + urlEncode(src.id) + "/children" + apiQuery([["limit", limit], ["offset", offset]])
    else if k = "watchlist"
        return "/watchlist" + apiQuery([["limit", limit], ["offset", offset]])
    else if k = "collections"
        return "/collections"
    else if k = "playlists"
        return "/playlists"
    else if k = "similar"
        return "/items/" + urlEncode(src.id) + "/similar?limit=40"
    else if k = "extras"
        return "/items/" + urlEncode(src.id) + "/extras"
    end if
    return "/items" + apiQuery([
        ["libraryId", getOr(src, "libraryId", invalid)],
        ["type", getOr(src, "type", invalid)],
        ["sort", getOr(src, "sort", invalid)],
        ["order", getOr(src, "order", invalid)],
        ["limit", limit],
        ["offset", offset]
    ])
end function

' A response → { items, total }: paged lists carry a total, plain arrays are the whole list.
function sourcePage(data as dynamic) as object
    if data = invalid then return { items: [], total: 0 }
    if type(data) = "roArray" then return { items: data, total: data.Count() }
    items = getOr(data, "items", [])
    if type(items) <> "roArray" then items = []
    return { items: items, total: toInt(getOr(data, "total", items.Count())) }
end function

' Card shape for a list of these item types: "square" (music, podcasts, books, photos), "landscape" (episodes and
' videos) or "poster".
function shapeFor(itemType as string) as string
    if isSquareType(itemType) or itemType = "photo" then return "square"
    if itemType = "episode" or itemType = "video" then return "landscape"
    return "poster"
end function

' Apply a card shape to a MarkupGrid of PosterItems that is `width` px wide.
sub shapeGrid(grid as object, shape as string, width as integer)
    if shape = "square"
        w = 200
        h = 276
        rows = 3
    else if shape = "landscape"
        w = 300
        h = 250
        rows = 3
    else
        w = 200
        h = 376
        rows = 2
    end if
    cols = Int((width + 24) / (w + 24))
    if cols < 1 then cols = 1
    grid.itemSize = [w, h]
    grid.itemSpacing = [24, 36]
    grid.numColumns = cols
    grid.numRows = rows
end sub

' Selecting a card in a grid: photos open in the viewer with the grid's other photos; songs and episodes play the grid
' from that one on; everything else goes where openContent() sends it.
sub openFromGrid(content as object, index as integer)
    c = content.getChild(index)
    if c = invalid then return
    if c.itemType = "photo"
        photos = []
        start = 0
        for i = 0 to content.getChildCount() - 1
            p = content.getChild(i)
            if p.itemType = "photo"
                if i = index then start = photos.Count()
                photos.Push({ id: p.itemId, title: p.fullTitle, path: p.imagePath })
            end if
        end for
        navigate("PhotoScreen", { photos: photos, index: start })
    else if c.itemType = "track"
        queue = []
        start = 0
        ' At most 300 songs from around the chosen one.
        first = index - 100
        if first < 0 then first = 0
        last = first + 299
        if last > content.getChildCount() - 1 then last = content.getChildCount() - 1
        for i = first to last
            t = content.getChild(i)
            if t.itemType = "track"
                if i = index then start = queue.Count()
                queue.Push(contentToQueueEntry(t))
            end if
        end for
        playAudio(queue, start)
    else if c.itemType = "video" and isNonEmptyString(c.extraType)
        navigate("PlayerScreen", { itemId: c.itemId, title: c.fullTitle })
    else
        openContent(c)
    end if
end sub
