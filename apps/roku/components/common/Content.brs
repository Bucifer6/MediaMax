' API objects (Item, Channel) → ContentNodes for RowList / MarkupGrid / MarkupList, and where selecting one leads.
' Custom fields: itemId, itemType, parentId, channelId, progress (0..1), played, landscape, square, badge, line2, meta,
' backdrop, fullTitle, positionMs.

' Item types that show square artwork (album covers, podcast and book covers).
function isSquareType(t as dynamic) as boolean
    return t = "artist" or t = "album" or t = "track" or t = "podcast" or t = "podcastepisode" or t = "audiobook" or t = "bookpart" or t = "playlist"
end function

' Audio leaves the AudioService plays.
function isAudioType(t as dynamic) as boolean
    return t = "track" or t = "podcastepisode" or t = "bookpart"
end function

' The item's display title: generated playlists (Liked songs, Daily mixes) carry a translation key.
function itemTitle(item as object) as string
    title = getOr(item, "title", "")
    key = getOr(item, "titleKey", "")
    if isNonEmptyString(key) then title = i18n(key, title, getOr(item, "titleVars", invalid))
    return title
end function

function itemToContent(item as object, landscape as boolean) as object
    node = CreateObject("roSGNode", "ContentNode")
    itemType = getOr(item, "type", "")
    title = itemTitle(item)
    square = isSquareType(itemType) and not landscape
    line2 = ""
    year = getOr(item, "year", invalid)
    yearText = ""
    if year <> invalid then yearText = toInt(year).ToStr()
    if itemType = "episode"
        show = getOr(item, "grandparentTitle", "")
        label = episodeLabel(item)
        if landscape
            line2 = joinNonEmpty([label, title], " · ")
            if show <> "" then title = show
        else
            line2 = label
        end if
    else if itemType = "track"
        line2 = trackArtist(item)
    else if itemType = "album"
        line2 = joinNonEmpty([getOr(item, "parentTitle", ""), yearText], " · ")
    else if itemType = "audiobook" or itemType = "podcast"
        line2 = getOr(item, "parentTitle", "")
    else if itemType = "podcastepisode" or itemType = "bookpart"
        line2 = msToRuntime(getOr(item, "durationMs", 0))
    else if itemType = "collection" or itemType = "playlist"
        n = toInt(getOr(item, "childCount", 0))
        if n > 0 then line2 = i18n("roku.itemCount", "{count} items", { count: n })
    else if itemType = "artist"
        line2 = ""
    else
        line2 = yearText
    end if

    image = ""
    if landscape
        image = imageUrl(getOr(item, "thumbUrl", invalid), 560)
        if image = "" then image = imageUrl(getOr(item, "backdropUrl", invalid), 560)
        if image = "" then image = imageUrl(getOr(item, "posterUrl", invalid), 300)
    else
        image = imageUrl(getOr(item, "posterUrl", invalid), 300)
        if image = "" then image = imageUrl(getOr(item, "thumbUrl", invalid), 300)
    end if

    ud = getOr(item, "userData", {})
    progress = 0.0
    duration = toInt(getOr(item, "durationMs", 0))
    resumeMs = toInt(getOr(ud, "positionMs", 0))
    if duration > 0 and resumeMs > 0 then progress = resumeMs / duration
    if progress > 1 then progress = 1.0

    badge = ""
    unplayed = toInt(getOr(ud, "unplayedCount", 0))
    if (itemType = "show" or itemType = "season" or itemType = "podcast") and unplayed > 0 then badge = unplayed.ToStr()

    meta = []
    if itemType = "episode" then meta.Push(joinNonEmpty([getOr(item, "grandparentTitle", ""), episodeLabel(item)], " · "))
    if itemType = "track" then meta.Push(joinNonEmpty([trackArtist(item), getOr(item, "parentTitle", "")], " · "))
    meta.Push(yearText)
    meta.Push(getOr(item, "contentRating", ""))
    meta.Push(msToRuntime(duration))
    rating = getOr(item, "communityRating", invalid)
    if isNumber(rating) and rating > 0 then meta.Push(Str(Int(rating * 10) / 10).Trim() + "/10")
    genres = getOr(item, "genres", [])
    if type(genres) = "roArray" and genres.Count() > 0 then meta.Push(genres[0])

    node.title = title
    node.HDPosterUrl = image
    node.FHDPosterUrl = image
    node.description = getOr(item, "overview", "")
    node.addFields({
        itemId: getOr(item, "id", ""),
        parentId: getOr(item, "parentId", ""),
        fullTitle: title,
        playedLabel: i18n("item.watched", "Watched"),
        meta: joinNonEmpty(meta, "  ·  "),
        backdrop: imageUrl(getOr(item, "backdropUrl", invalid), 1280),
        imagePath: getOr(item, "posterUrl", ""),
        extraType: getOr(item, "extraType", ""),
        itemType: itemType,
        channelId: "",
        line2: line2,
        progress: progress,
        positionMs: resumeMs,
        durationMs: duration,
        played: getOr(ud, "played", false) = true and not isSquareType(itemType),
        landscape: landscape,
        square: square,
        badge: badge
    })
    return node
end function

' "Artist" of a track: its display artist (featured artists included), else the album artist.
function trackArtist(item as object) as string
    music = getOr(item, "music", {})
    a = getOr(music, "displayArtist", "")
    if not isNonEmptyString(a) then a = getOr(item, "grandparentTitle", "")
    if not isNonEmptyString(a) then a = getOr(item, "parentTitle", "")
    return a
end function

function channelToContent(ch as object) as object
    node = CreateObject("roSGNode", "ContentNode")
    num = getOr(ch, "number", invalid)
    name = getOr(ch, "name", "")
    label = name
    if num <> invalid then label = toInt(num).ToStr() + "  " + name
    now = getOr(ch, "nowPlaying", invalid)
    nxt = getOr(ch, "next", invalid)
    nowText = i18n("roku.noGuideData", "No guide data")
    progress = 0.0
    if now <> invalid
        nowText = getOr(now, "title", "")
        st = isoToSeconds(getOr(now, "start", ""))
        en = isoToSeconds(getOr(now, "end", ""))
        if en > st then progress = (nowSeconds() - st) / (en - st)
        if progress < 0 then progress = 0.0
        if progress > 1 then progress = 1.0
    end if
    nextText = ""
    if nxt <> invalid then nextText = i18n("roku.nextProgram", "Next: {time}  {title}", { time: isoToLocalTime(getOr(nxt, "start", "")), title: getOr(nxt, "title", "") })
    logo = imageUrl(getOr(ch, "logoUrl", invalid), 240)
    node.title = label
    node.HDPosterUrl = logo
    node.FHDPosterUrl = logo
    node.description = nowText
    favLabel = ""
    if getOr(ch, "favorite", false) = true then favLabel = UCase(i18n("item.favourite", "Favourite"))
    node.addFields({
        fullTitle: name,
        meta: nextText,
        backdrop: "",
        imagePath: "",
        extraType: "",
        itemId: "",
        parentId: "",
        itemType: "channel",
        channelId: getOr(ch, "id", ""),
        line2: nowText,
        nextLine: nextText,
        progress: progress,
        positionMs: 0,
        durationMs: 0,
        played: false,
        landscape: true,
        square: false,
        badge: "",
        favLabel: favLabel,
        favorite: getOr(ch, "favorite", false) = true
    })
    return node
end function

' Item types this channel can open: video (detail screen and player), music, podcasts, audiobooks (audio player),
' photos (viewer), collections and playlists (browse).
function isSupportedItem(item as object) as boolean
    t = getOr(item, "type", "")
    return isVideoItem(item) or isSquareType(t) or t = "photo" or t = "collection"
end function

' Video item types (detail screen + video player).
function isVideoItem(item as object) as boolean
    t = getOr(item, "type", "")
    return t = "movie" or t = "show" or t = "season" or t = "episode" or t = "video"
end function

' Append items to a parent ContentNode, skipping the ones this channel can't open.
sub appendItems(parent as object, items as dynamic, landscape as boolean)
    if items = invalid then return
    for each it in items
        if isSupportedItem(it) then parent.appendChild(itemToContent(it, landscape))
    end for
end sub

' ------------------------------------------------------------------ opening content (screens include Screen.brs)

' Where selecting a card leads: video → detail, collections / playlists → their members, artists / albums / podcasts /
' audiobooks → the audio detail screen, a song / episode / part → plays it, a photo → the viewer.
sub openContent(c as object)
    t = c.itemType
    if t = "channel"
        navigate("PlayerScreen", { channelId: c.channelId, title: c.fullTitle })
    else if t = "collection" or t = "playlist"
        navigate("BrowseScreen", { source: "children", itemId: c.itemId, title: c.fullTitle, itemType: t })
    else if t = "artist" or t = "album" or t = "podcast" or t = "audiobook"
        navigate("AudioDetailScreen", { itemId: c.itemId })
    else if t = "bookpart" and isNonEmptyString(c.parentId)
        navigate("AudioDetailScreen", { itemId: c.parentId })
    else if t = "track" or t = "podcastepisode"
        playAudio([contentToQueueEntry(c)], 0)
    else if t = "photo"
        navigate("PhotoScreen", { photos: [{ id: c.itemId, title: c.fullTitle }], index: 0 })
    else
        navigate("DetailScreen", { itemId: c.itemId })
    end if
end sub

' Queue entry for the AudioService: { id, title, subtitle, art, type, startMs }.
function contentToQueueEntry(c as object) as object
    startMs = 0
    ' Podcasts and audiobooks resume; songs start from the top.
    if c.itemType <> "track" and c.positionMs <> invalid then startMs = c.positionMs
    return { id: c.itemId, title: c.fullTitle, subtitle: c.line2, art: c.HDPosterUrl, type: c.itemType, startMs: startMs }
end function

function itemToQueueEntry(item as object) as object
    startMs = 0
    t = getOr(item, "type", "")
    if t <> "track" then startMs = toInt(getOr(getOr(item, "userData", {}), "positionMs", 0))
    subtitle = trackArtist(item)
    if t = "bookpart" or t = "podcastepisode" then subtitle = getOr(item, "parentTitle", "")
    return { id: getOr(item, "id", ""), title: itemTitle(item), subtitle: subtitle, art: imageUrl(getOr(item, "posterUrl", invalid), 600), type: t, startMs: startMs }
end function

' Start the AudioService on a queue and open Now Playing.
sub playAudio(queue as object, index as integer)
    audio = m.scene.findNode("audioService")
    if audio = invalid or queue.Count() = 0 then return
    audio.command = { action: "load", queue: queue, index: index }
    navigate("NowPlayingScreen", {})
end sub
