// mdly AppleScript bridge: serves the scripting dictionary in mdly.sdef.
//
// Electron has no AppleScript support, so this N-API module supplies the
// Cocoa Scripting objects the dictionary names (application -> windows ->
// tabs). Reads are answered synchronously from a snapshot the main process
// pushes with setSnapshot() after every tab change (no JS call inside an
// Apple Event handler); changes (switch tab, close tab, bring window front)
// are queued to JS through a thread-safe function and applied by the tab
// model. Everything runs on the main thread: Apple Events are dispatched by
// the AppKit run loop, which is Electron's main (Node) thread.

#import <ApplicationServices/ApplicationServices.h>
#import <Cocoa/Cocoa.h>
#include <node_api.h>

static NSMutableDictionary *gSnapshot = nil;
static napi_threadsafe_function gCommand = nullptr;

static NSArray *SnapshotWindows() {
  NSArray *windows = gSnapshot[@"windows"];
  return [windows isKindOfClass:[NSArray class]] ? windows : @[];
}

static void SendCommand(NSDictionary *command) {
  if (!gCommand) return;
  NSData *json = [NSJSONSerialization dataWithJSONObject:command options:0 error:nil];
  if (!json) return;
  char *payload = strndup((const char *)json.bytes, json.length);
  if (napi_call_threadsafe_function(gCommand, payload, napi_tsfn_nonblocking) != napi_ok) {
    free(payload);
  }
}

@class MDLYScriptWindow;

@interface MDLYScriptTab : NSObject
@property(nonatomic, strong) NSDictionary *data;
@property(nonatomic, strong) MDLYScriptWindow *window;
@property(nonatomic) NSInteger position;
- (NSString *)uniqueID;
@end

@interface MDLYScriptWindow : NSObject
@property(nonatomic, strong) NSMutableDictionary *data;
@property(nonatomic) NSInteger position;
- (NSNumber *)uniqueID;
- (NSArray *)scriptTabs;
@end

static NSString *StringOf(id value) {
  return [value isKindOfClass:[NSString class]] ? value : @"";
}

@implementation MDLYScriptWindow

- (NSNumber *)uniqueID {
  return [self.data[@"id"] isKindOfClass:[NSNumber class]] ? self.data[@"id"] : @0;
}
- (NSString *)name { return StringOf(self.data[@"name"]); }
- (NSString *)workspace { return StringOf(self.data[@"workspace"]); }
- (NSNumber *)orderedIndex { return @(self.position + 1); }
- (void)setOrderedIndex:(NSNumber *)index {
  if (index.integerValue != 1) return;
  SendCommand(@{@"type" : @"focusWindow", @"windowId" : self.uniqueID});
}

- (NSData *)boundsAsQDRect {
  NSArray *b = self.data[@"bounds"];
  Rect rect = {0, 0, 0, 0};
  if ([b isKindOfClass:[NSArray class]] && b.count == 4) {
    short x = [b[0] shortValue], y = [b[1] shortValue];
    short w = [b[2] shortValue], h = [b[3] shortValue];
    rect.top = y;
    rect.left = x;
    rect.bottom = (short)(y + h);
    rect.right = (short)(x + w);
  }
  return [NSData dataWithBytes:&rect length:sizeof(rect)];
}

- (NSArray *)scriptTabs {
  NSArray *tabs = self.data[@"tabs"];
  if (![tabs isKindOfClass:[NSArray class]]) return @[];
  NSMutableArray *out = [NSMutableArray arrayWithCapacity:tabs.count];
  [tabs enumerateObjectsUsingBlock:^(id tab, NSUInteger i, BOOL *stop) {
    MDLYScriptTab *t = [MDLYScriptTab new];
    t.data = tab;
    t.window = self;
    t.position = (NSInteger)i;
    [out addObject:t];
  }];
  return out;
}

- (id)valueInScriptTabsWithUniqueID:(id)uniqueID {
  NSString *wanted = [uniqueID description];
  for (MDLYScriptTab *tab in self.scriptTabs) {
    if ([tab.uniqueID isEqualToString:wanted]) return tab;
  }
  return nil;
}

- (NSNumber *)activeTabIndex {
  id value = self.data[@"activeTabIndex"];
  return [value isKindOfClass:[NSNumber class]] ? value : @0;
}

- (void)setActiveTabIndex:(NSNumber *)index {
  NSInteger n = index.integerValue;
  NSArray *tabs = self.scriptTabs;
  if (n < 1 || n > (NSInteger)tabs.count) {
    NSScriptCommand *command = [NSScriptCommand currentCommand];
    command.scriptErrorNumber = errAEIllegalIndex;
    command.scriptErrorString = @"No tab at that index.";
    return;
  }
  // Optimistic: an immediate `get active tab index` sees the switch.
  self.data[@"activeTabIndex"] = @(n);
  SendCommand(@{
    @"type" : @"activateTab",
    @"windowId" : self.uniqueID,
    @"tabId" : ((MDLYScriptTab *)tabs[n - 1]).uniqueID
  });
}

- (MDLYScriptTab *)activeTab {
  NSInteger n = self.activeTabIndex.integerValue;
  NSArray *tabs = self.scriptTabs;
  return n >= 1 && n <= (NSInteger)tabs.count ? tabs[n - 1] : nil;
}

- (NSScriptObjectSpecifier *)objectSpecifier {
  NSScriptClassDescription *app =
      [NSScriptClassDescription classDescriptionForClass:[NSApp class]];
  return [[NSUniqueIDSpecifier alloc] initWithContainerClassDescription:app
                                                     containerSpecifier:nil
                                                                    key:@"mdlyScriptWindows"
                                                               uniqueID:self.uniqueID];
}

@end

@implementation MDLYScriptTab

- (NSString *)uniqueID { return StringOf(self.data[@"id"]); }
- (NSString *)title { return StringOf(self.data[@"title"]); }
- (NSString *)URL { return StringOf(self.data[@"url"]); }
- (NSString *)path { return StringOf(self.data[@"path"]); }
- (NSNumber *)tabIndex { return @(self.position + 1); }
- (NSNumber *)loading { return @NO; }
- (NSNumber *)deleted { return @([self.data[@"deleted"] boolValue]); }

- (id)handleCloseScriptCommand:(NSCloseCommand *)command {
  SendCommand(@{
    @"type" : @"closeTab",
    @"windowId" : self.window.uniqueID,
    @"tabId" : self.uniqueID
  });
  return nil;
}

- (NSScriptObjectSpecifier *)objectSpecifier {
  NSScriptClassDescription *windowClass =
      [NSScriptClassDescription classDescriptionForClass:[MDLYScriptWindow class]];
  return [[NSUniqueIDSpecifier alloc] initWithContainerClassDescription:windowClass
                                                     containerSpecifier:[self.window objectSpecifier]
                                                                    key:@"scriptTabs"
                                                               uniqueID:self.uniqueID];
}

@end

@interface NSApplication (MDLYScripting)
@end

@implementation NSApplication (MDLYScripting)

- (NSArray *)mdlyScriptWindows {
  NSArray *windows = SnapshotWindows();
  NSMutableArray *out = [NSMutableArray arrayWithCapacity:windows.count];
  [windows enumerateObjectsUsingBlock:^(id data, NSUInteger i, BOOL *stop) {
    if (![data isKindOfClass:[NSMutableDictionary class]]) return;
    MDLYScriptWindow *w = [MDLYScriptWindow new];
    w.data = data;
    w.position = (NSInteger)i;
    [out addObject:w];
  }];
  return out;
}

- (id)valueInMdlyScriptWindowsWithUniqueID:(id)uniqueID {
  NSInteger wanted = [uniqueID integerValue];
  for (MDLYScriptWindow *w in self.mdlyScriptWindows) {
    if (w.uniqueID.integerValue == wanted) return w;
  }
  return nil;
}

- (NSString *)mdlyAppName { return StringOf(gSnapshot[@"appName"]); }
- (NSString *)mdlyAppVersion { return StringOf(gSnapshot[@"version"]); }

@end

// ── N-API ────────────────────────────────────────────────────────────

static void CallJs(napi_env env, napi_value callback, void *context, void *data) {
  char *payload = (char *)data;
  if (env && callback) {
    napi_value arg, undefined;
    napi_create_string_utf8(env, payload, NAPI_AUTO_LENGTH, &arg);
    napi_get_undefined(env, &undefined);
    napi_call_function(env, undefined, callback, 1, &arg, nullptr);
  }
  free(payload);
}

/** start(onCommand: (json: string) => void): installs the command callback. */
static napi_value Start(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  napi_valuetype type;
  if (argc < 1 || napi_typeof(env, argv[0], &type) != napi_ok || type != napi_function) {
    napi_throw_type_error(env, nullptr, "start(onCommand) needs a function");
    return nullptr;
  }
  if (gCommand) {
    napi_release_threadsafe_function(gCommand, napi_tsfn_abort);
    gCommand = nullptr;
  }
  napi_value name;
  napi_create_string_utf8(env, "mdlyAppleScriptCommand", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, argv[0], nullptr, name, 0, 1, nullptr, nullptr,
                                      nullptr, CallJs, &gCommand) != napi_ok) {
    napi_throw_error(env, nullptr, "could not create the command callback");
    return nullptr;
  }
  // Never keeps the app alive on its own.
  napi_unref_threadsafe_function(env, gCommand);
  return nullptr;
}

/** setSnapshot(json: string): the windows/tabs AppleScript reads. */
static napi_value SetSnapshot(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 1) return nullptr;
  size_t length = 0;
  if (napi_get_value_string_utf8(env, argv[0], nullptr, 0, &length) != napi_ok) {
    napi_throw_type_error(env, nullptr, "setSnapshot(json) needs a string");
    return nullptr;
  }
  char *buffer = (char *)malloc(length + 1);
  napi_get_value_string_utf8(env, argv[0], buffer, length + 1, &length);
  NSData *data = [NSData dataWithBytesNoCopy:buffer length:length freeWhenDone:YES];
  id parsed = [NSJSONSerialization JSONObjectWithData:data
                                              options:NSJSONReadingMutableContainers
                                                error:nil];
  if ([parsed isKindOfClass:[NSMutableDictionary class]]) gSnapshot = parsed;
  return nullptr;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor props[] = {
      {"start", nullptr, Start, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"setSnapshot", nullptr, SetSnapshot, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, 2, props);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
