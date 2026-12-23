// The system's text size in the iPhone, iPad and Android app (#1570): Dynamic
// Type and Android's "Font size". The app hands it over as a factor
// (window.FlowplanApp.textScale, flowplan-app's src/text-scale.ts) and tells
// a change with the event "flowplan:text-scale"; it becomes
// --app-text-scale on <html>, which the text of documents, records and
// comments is multiplied with (--text-scale, app/globals.css "Text size").
// Menus, the sidebar and toolbars keep their sizes, so the layout holds.
//
// From 1 to 1.5, checked here again. Older apps hand over nothing: the page
// stays as it is. Set before the first paint (app/layout.tsx), so nothing
// jumps; the app tells the size once more when the page has loaded, for web
// views that start its bridge after this script.
export const APP_TEXT_SCALE_MAX = 1.5;

export const APP_TEXT_SCALE_SCRIPT = `(function(){try{if(!/\\bFlowplanMobile\\//.test(navigator.userAgent||""))return;var s=document.documentElement.style,a=function(v){v=typeof v==="number"&&v>1?Math.min(v,${APP_TEXT_SCALE_MAX}):1;if(v>1)s.setProperty("--app-text-scale",String(v));else s.removeProperty("--app-text-scale")};a(window.FlowplanApp&&window.FlowplanApp.textScale);window.addEventListener("flowplan:text-scale",function(e){a(e.detail)})}catch(e){}})()`;
