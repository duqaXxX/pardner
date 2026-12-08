/**
 * What the pairing's phases tell the person, in the frozen app's words (`PairingPhase` of
 * `PairingController.swift`). The sentences built around an error are `problem.ts`'s.
 */
export const RETRY = "Retry, or quit Pardner and open it again.";
export const NO_ENCLAVE = "Pardner cannot pair this computer: this Mac has no Secure Enclave.";
export const MALFORMED_STORE =
  "This Mac becomes a new device. Remove the old one from another of your devices.";
export const NEWER_STORE =
  "This Mac's pairing file was written by a newer version of Pardner. Update Pardner.";
export const KEYS_WITHOUT_STORE =
  "This Mac holds device keys that no pairing owns. Pair again makes it a new device; remove the old one from another device.";
export const JOIN_MISMATCH =
  "The relay did not serve a log that holds this Mac. Pair again starts over; remove any entry this attempt left from another of your devices.";
export const JOIN_UNMADE = "This Mac cannot make its pairing string. Pair again to start over.";
export const PUT_BACK =
  "This relay was put back. Set up a new relay with pardner relay init under a new --instance name, or after moving the old relay's folder away, then pair this Mac again.";
export const LINK_FAULT =
  "The relay sent something that fails Pardner's checks. Set up a new relay with pardner relay init under a new --instance name, or after moving the old relay's folder away, then pair this Mac again.";
export const STORE_FAILED =
  "Pardner could not save what it is sending (the disk may be full). Nothing was lost on the relay.";
export const RECOVERY_QUIT =
  "The recovery is paused. Your recovery key and this Mac's keys are kept. Pardner asks for your recovery key again when you press Retry or open it again. Quit Pardner to leave it for now.";
