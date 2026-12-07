' Helpers for screens (components extending BaseScreen). Call screenInit(defaultFocusNode) from init().

sub screenInit(defaultFocus as dynamic)
    ' Screens are created before they're attached to the scene, so getScene() can be invalid during init().
    m.scene = m.top.getScene()
    if m.scene = invalid then m.scene = m.global.scene
    m.defaultFocus = defaultFocus
    m.lastFocus = invalid
    m.top.observeField("focusedChild", "onScreenFocusChanged")
    m.top.observeField("closing", "onScreenClosing")
    applyTheme(m.top)
    styleControls(m.top)
end sub

' Cancel in-flight ApiTasks when a screen is popped so detached screens never mutate the new screen's state.
sub onScreenClosing()
    if m.top.closing = true then apiCancelAll()
end sub

' Lists and buttons get Vibe's focus styling (Theme.brs); call again for controls created later.
sub styleControls(node as object)
    t = node.subtype()
    if t = "LabelList"
        styleList(node)
        return
    else if t = "ButtonGroup" or t = "Button"
        styleButtons(node)
        return
    else if t = "RowList" or t = "MarkupGrid" or t = "MarkupList"
        return
    end if
    for i = 0 to node.getChildCount() - 1
        styleControls(node.getChild(i))
    end for
end sub

' MainScene focuses the screen node itself; hand focus on to the last focused (or default) child.
sub onScreenFocusChanged()
    if not m.top.hasFocus() then return
    target = m.lastFocus
    if target = invalid then target = m.defaultFocus
    if target <> invalid then target.setFocus(true)
end sub

sub focusNode(node as object)
    m.lastFocus = node
    node.setFocus(true)
end sub

sub navigate(screen as string, params = {} as object)
    m.scene.navigate = { screen: screen, params: params }
end sub

sub goBack()
    m.scene.goBack = true
end sub

sub showToast(message as string)
    m.scene.toast = message
end sub

sub setLoading(on as boolean)
    m.scene.loading = on
end sub

' Message dialog with an OK button.
sub showMessage(title as string, message as string)
    dlg = CreateObject("roSGNode", "StandardMessageDialog")
    dlg.title = title
    dlg.message = [message]
    dlg.buttons = ["OK"]
    dlg.observeField("buttonSelected", "onMessageDialogDone")
    dlg.observeField("wasClosed", "onMessageDialogDone")
    m.scene.dialog = dlg
end sub

' Closes the dialog that fired (a later dialog may already be showing) and gives focus back to the screen.
sub onMessageDialogDone(event as object)
    dlg = event.getRoSGNode()
    dlg.unobserveField("wasClosed")
    dlg.unobserveField("buttonSelected")
    current = m.scene.dialog
    if current <> invalid and current.isSameNode(dlg)
        dlg.close = true
        restoreFocus()
    end if
end sub

sub restoreFocus()
    target = m.lastFocus
    if target = invalid then target = m.defaultFocus
    if target <> invalid and m.top.visible then target.setFocus(true)
end sub

' Option picker: a dialog with one button per choice. `callback` receives the node event of `buttonSelected`.
function showChoiceDialog(title as string, choices as object, callback as string) as object
    dlg = CreateObject("roSGNode", "StandardMessageDialog")
    dlg.title = title
    dlg.buttons = choices
    dlg.observeField("buttonSelected", callback)
    dlg.observeField("wasClosed", "onMessageDialogDone")
    m.scene.dialog = dlg
    return dlg
end function

sub closeDialog()
    dlg = m.scene.dialog
    if dlg <> invalid
        dlg.unobserveField("wasClosed")
        dlg.unobserveField("buttonSelected")
        dlg.close = true
    end if
    restoreFocus()
end sub

' On-screen keyboard. `callback` gets the node event of `buttonSelected`; read the text from m.keyboardDialog.text.
function showKeyboard(title as string, text as string, secure as boolean, callback as string, hint = "" as string) as object
    dlg = CreateObject("roSGNode", "StandardKeyboardDialog")
    dlg.title = title
    dlg.text = text
    if hint <> "" then dlg.message = [hint]
    dlg.buttons = ["OK", "Cancel"]
    if secure then dlg.keyboardDomain = "password"
    dlg.observeField("buttonSelected", callback)
    dlg.observeField("wasClosed", "onMessageDialogDone")
    m.keyboardDialog = dlg
    m.scene.dialog = dlg
    return dlg
end function

' Numeric PIN pad. `callback` gets the node event of `buttonSelected`; the PIN is m.pinDialog.pin.
function showPinPad(title as string, pinLength as integer, callback as string) as object
    dlg = CreateObject("roSGNode", "StandardPinPadDialog")
    dlg.title = title
    if pinLength > 0 and dlg.hasField("pinPad") and dlg.pinPad <> invalid then dlg.pinPad.pinLength = pinLength
    dlg.buttons = ["OK", "Cancel"]
    dlg.observeField("buttonSelected", callback)
    dlg.observeField("wasClosed", "onMessageDialogDone")
    m.pinDialog = dlg
    m.scene.dialog = dlg
    return dlg
end function

' 429 lockouts (pin_locked, account_locked, too_many_attempts) with the wait the server sends (retryAfter, seconds).
function lockoutText(res as object) as string
    secs = toInt(getOr(res.data, "retryAfter", 0))
    mins = 15
    if secs > 0 then mins = Int((secs + 59) / 60)
    if mins < 1 then mins = 1
    code = res.errorCode
    if code = "pin_locked" then return i18n("web.login.pinLocked", "Too many wrong PINs. Try again in {count} minutes.", { count: mins })
    if code = "too_many_attempts" then return i18n("web.login.tooManyAttempts", "Too many sign-in attempts. Try again in {count} minutes.", { count: mins })
    return i18n("web.login.accountLocked", "Too many failed attempts. Try again in {count} minutes.", { count: mins })
end function
