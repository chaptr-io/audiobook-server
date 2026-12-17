package com.audiobookserver.app.ui

/**
 * Builds the JavaScript snippet evaluated in the WebView when the soft keyboard expands.
 *
 * Ensures obscured in-flow form inputs are scrolled into view while preventing unnecessary page
 * shifts when:
 * - the focused input is already comfortably visible above the keyboard, or
 * - the focused input lives inside a `position: fixed` or `position: sticky` container
 *   (e.g. AppHeader, StickyToolbar, top-layer popovers, or modals), where scrolling `window`
 *   only shifts the page body behind the chrome.
 */
internal fun buildScrollFocusedWebInputJs(): String =
    "(function(){" +
        "var el=document.activeElement;" +
        "if(!el)return;" +
        "var tag=el.tagName;" +
        "if(tag!=='INPUT'&&tag!=='TEXTAREA'&&tag!=='SELECT'&&!el.isContentEditable)return;" +
        "var fixedOrStickyAncestor=null;" +
        "var innerScroller=null;" +
        "var node=el.parentElement;" +
        "while(node&&node!==document.body&&node!==document.documentElement){" +
        "var st=window.getComputedStyle(node);" +
        "if(!innerScroller&&(st.overflowY==='auto'||st.overflowY==='scroll')&&node.scrollHeight>node.clientHeight+1){" +
        "innerScroller=node;" +
        "}" +
        "if(st.position==='fixed'||st.position==='sticky'){" +
        "fixedOrStickyAncestor=node;" +
        "break;" +
        "}" +
        "node=node.parentElement;" +
        "}" +
        "var rect=el.getBoundingClientRect();" +
        "var vpHeight=(window.visualViewport&&window.visualViewport.height)||window.innerHeight||document.documentElement.clientHeight;" +
        "var rootStyle=window.getComputedStyle(document.documentElement);" +
        "var headerH=parseFloat(rootStyle.getPropertyValue('--app-header-height'))||0;" +
        "var insetTop=parseFloat(rootStyle.getPropertyValue('--native-inset-top'))||0;" +
        "var topBound=Math.max(headerH,insetTop)+8;" +
        "var bottomBound=Math.max(topBound+32,vpHeight-16);" +
        "if(rect.top>=topBound&&rect.bottom<=bottomBound)return;" +
        "if(fixedOrStickyAncestor){" +
        "if(innerScroller){" +
        "var scRect=innerScroller.getBoundingClientRect();" +
        "var scTop=Math.max(scRect.top,topBound);" +
        "var scBottom=Math.min(scRect.bottom,bottomBound);" +
        "if(rect.top<scTop){" +
        "innerScroller.scrollBy({top:rect.top-scTop-8,behavior:'smooth'});" +
        "}else if(rect.bottom>scBottom){" +
        "innerScroller.scrollBy({top:rect.bottom-scBottom+8,behavior:'smooth'});" +
        "}" +
        "}" +
        "return;" +
        "}" +
        "el.scrollIntoView({block:'center',behavior:'smooth'});" +
        "})();"
