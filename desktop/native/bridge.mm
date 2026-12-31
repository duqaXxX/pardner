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
static napi_value MakeAgreement(napi_env env, napi_callback_info info) { @autoreleasepool { NSError *e = nil; return Out(env, [PKKeyStore makeAgreementAndReturnError:&e], e); } }
static napi_value MakeMldsa(napi_env env, napi_callback_info info) { @autoreleasepool { NSError *e = nil; return Out(env, [PKKeyStore makeMldsaAndReturnError:&e], e); } }
static napi_value MakeMlkem(napi_env env, napi_callback_info info) { @autoreleasepool { NSError *e = nil; return Out(env, [PKKeyStore makeMlkemAndReturnError:&e], e); } }
static napi_value MldsaPublic(napi_env env, napi_callback_info info) { @autoreleasepool {
  NSData *blob = Bytes(env, info, 0); if (!blob) return Fail(env, nil);
  NSError *e = nil; return Out(env, [PKKeyStore mldsaPublic:blob error:&e], e); } }
static napi_value MlkemPublic(napi_env env, napi_callback_info info) { @autoreleasepool {
  NSData *blob = Bytes(env, info, 0); if (!blob) return Fail(env, nil);
  NSError *e = nil; return Out(env, [PKKeyStore mlkemPublic:blob error:&e], e); } }
static napi_value MldsaSign(napi_env env, napi_callback_info info) { @autoreleasepool {
  NSData *blob = Bytes(env, info, 0), *message = Bytes(env, info, 1); if (!blob || !message) return Fail(env, nil);
  NSError *e = nil; return Out(env, [PKKeyStore mldsaSign:blob message:message error:&e], e); } }
static napi_value MlkemDecapsulate(napi_env env, napi_callback_info info) { @autoreleasepool {
  NSData *blob = Bytes(env, info, 0), *ciphertext = Bytes(env, info, 1); if (!blob || !ciphertext) return Fail(env, nil);
  NSError *e = nil; return Out(env, [PKKeyStore mlkemDecapsulate:blob ciphertext:ciphertext error:&e], e); } }
// No copy of the input, unlike `Bytes`: it holds shared secrets. The digest is written into the Node buffer.
static napi_value Sha3_256(napi_env env, napi_callback_info info) {
  napi_value v = Arg(env, info, 0), out; bool is = false; void *digest, *p; size_t n;
  if (!v || napi_is_buffer(env, v, &is) != napi_ok || !is) return Fail(env, nil);
  if (napi_create_buffer(env, 32, &digest, &out) != napi_ok || napi_get_buffer_info(env, v, &p, &n) != napi_ok) return Fail(env, nil);
  [PKKeyStore sha3:p count:(NSInteger)n into:digest]; return out; }
static napi_value PublicKey(napi_env env, napi_callback_info info) { @autoreleasepool {
  NSData *blob = Bytes(env, info, 0); if (!blob) return Fail(env, nil);
  NSError *e = nil; return Out(env, [PKKeyStore publicKey:blob error:&e], e); } }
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
    {"makeAgreement", NULL, MakeAgreement, NULL, NULL, NULL, napi_default, NULL},
    {"publicKey", NULL, PublicKey, NULL, NULL, NULL, napi_default, NULL},
    {"agree", NULL, Agree, NULL, NULL, NULL, napi_default, NULL},
    {"excludeFromBackup", NULL, ExcludeFromBackup, NULL, NULL, NULL, napi_default, NULL},
    {"makeMldsa", NULL, MakeMldsa, NULL, NULL, NULL, napi_default, NULL},
    {"makeMlkem", NULL, MakeMlkem, NULL, NULL, NULL, napi_default, NULL},
    {"mldsaPublic", NULL, MldsaPublic, NULL, NULL, NULL, napi_default, NULL},
    {"mlkemPublic", NULL, MlkemPublic, NULL, NULL, NULL, napi_default, NULL},
    {"mldsaSign", NULL, MldsaSign, NULL, NULL, NULL, napi_default, NULL},
    {"mlkemDecapsulate", NULL, MlkemDecapsulate, NULL, NULL, NULL, napi_default, NULL},
    {"sha3_256", NULL, Sha3_256, NULL, NULL, NULL, napi_default, NULL},
  };
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  return exports;
}
