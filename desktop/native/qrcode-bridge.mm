// The Node-API bridge of the QR code (`qrcode.swift`): C calls only, as `bridge.mm`. `png(message)` takes
// the text's bytes and answers the picture's; a wrong argument, and a text no QR code holds, throw an
// Error whose `code` is `fault`.
#import <Foundation/Foundation.h>
#include <node_api.h>
#import "qrcode-Swift.h"

static napi_value Fail(napi_env env) {
  napi_throw_error(env, "fault", "the QR code could not be drawn");
  return NULL;
}
static napi_value Png(napi_env env, napi_callback_info info) { @autoreleasepool {
  size_t argc = 1; napi_value argv[1]; bool is = false; void *p; size_t n;
  if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc < 1 ||
      napi_is_buffer(env, argv[0], &is) != napi_ok || !is || napi_get_buffer_info(env, argv[0], &p, &n) != napi_ok)
    return Fail(env);
  NSData *png = [PKQRCode png:[NSData dataWithBytes:p length:n]];
  napi_value out; void *copy;
  if (!png || napi_create_buffer_copy(env, png.length, png.bytes, &copy, &out) != napi_ok) return Fail(env);
  return out;
} }

NAPI_MODULE_INIT() {
  napi_property_descriptor props[] = {{"png", NULL, Png, NULL, NULL, NULL, napi_default, NULL}};
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  return exports;
}
