// The Node-API bridge of the key store: C calls only, so that the addon works on any Node and on Electron's
// (the ABI is stable). The mechanism is the prototype's (`k-enclave/addon/bridge.mm`). A call that fails throws an
// Error whose `code` is `bad-peer` or `fault`; a wrong argument is a `fault`.
#import <Foundation/Foundation.h>
#include <node_api.h>
#import "keystore-Swift.h"

static napi_value Fail(napi_env env, NSError *e) {
  const char *code = (e && e.code == PKError.badPeer) ? "bad-peer" : "fault";
  napi_throw_error(env, code, e ? e.localizedDescription.UTF8String : "the Secure Enclave key store was called with a wrong argument");
  return NULL;
}
static napi_value Out(napi_env env, NSData *d, NSError *e) {
  if (!d) return Fail(env, e);
  napi_value out; void *copy;
  if (napi_create_buffer_copy(env, d.length, d.bytes, &copy, &out) != napi_ok) return Fail(env, nil);
  return out;
}
static napi_value Arg(napi_env env, napi_callback_info info, size_t index) {
  size_t argc = 2; napi_value argv[2];
  if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || index >= argc) return NULL;
  return argv[index];
}
static NSData *Bytes(napi_env env, napi_callback_info info, size_t index) {
  napi_value v = Arg(env, info, index); bool is = false; void *p; size_t n;
  if (!v || napi_is_buffer(env, v, &is) != napi_ok || !is || napi_get_buffer_info(env, v, &p, &n) != napi_ok) return nil;
  return [NSData dataWithBytes:p length:n];
}
static napi_value Available(napi_env env, napi_callback_info info) { napi_value v; napi_get_boolean(env, [PKKeyStore available], &v); return v; }
static napi_value MakeSigning(napi_env env, napi_callback_info info) { @autoreleasepool { NSError *e = nil; return Out(env, [PKKeyStore makeSigningAndReturnError:&e], e); } }
static napi_value MakeAgreement(napi_env env, napi_callback_info info) { @autoreleasepool { NSError *e = nil; return Out(env, [PKKeyStore makeAgreementAndReturnError:&e], e); } }
static napi_value PublicKey(napi_env env, napi_callback_info info) { @autoreleasepool {
  NSData *blob = Bytes(env, info, 0); napi_value use = Arg(env, info, 1); char word[16] = {0}; size_t n = 0;
  if (!blob || !use || napi_get_value_string_utf8(env, use, word, sizeof word, &n) != napi_ok) return Fail(env, nil);
  NSError *e = nil; return Out(env, [PKKeyStore publicKey:blob receive:strcmp(word, "receive") == 0 error:&e], e); } }
static napi_value Sign(napi_env env, napi_callback_info info) { @autoreleasepool {
  NSData *blob = Bytes(env, info, 0), *message = Bytes(env, info, 1); if (!blob || !message) return Fail(env, nil);
  NSError *e = nil; return Out(env, [PKKeyStore sign:blob message:message error:&e], e); } }
static napi_value Agree(napi_env env, napi_callback_info info) { @autoreleasepool {
  NSData *blob = Bytes(env, info, 0), *peer = Bytes(env, info, 1); if (!blob || !peer) return Fail(env, nil);
  NSError *e = nil; return Out(env, [PKKeyStore agree:blob peer:peer error:&e], e); } }
static napi_value ExcludeFromBackup(napi_env env, napi_callback_info info) { @autoreleasepool {
  NSData *path = Bytes(env, info, 0); if (!path) return Fail(env, nil);
  NSError *e = nil; if (![PKKeyStore excludeFromBackup:path error:&e]) return Fail(env, e);
  napi_value undefined; napi_get_undefined(env, &undefined); return undefined; } }

NAPI_MODULE_INIT() {
  napi_property_descriptor props[] = {
    {"available", NULL, Available, NULL, NULL, NULL, napi_default, NULL},
    {"makeSigning", NULL, MakeSigning, NULL, NULL, NULL, napi_default, NULL},
    {"makeAgreement", NULL, MakeAgreement, NULL, NULL, NULL, napi_default, NULL},
    {"publicKey", NULL, PublicKey, NULL, NULL, NULL, napi_default, NULL},
    {"sign", NULL, Sign, NULL, NULL, NULL, napi_default, NULL},
    {"agree", NULL, Agree, NULL, NULL, NULL, napi_default, NULL},
    {"excludeFromBackup", NULL, ExcludeFromBackup, NULL, NULL, NULL, napi_default, NULL},
  };
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  return exports;
}
