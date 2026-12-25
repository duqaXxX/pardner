/** The label of a menu's entry; a file of its own, so that a page with no menu does not load the host's contract. */
import { cutAt } from "../../../src/core/reply/words.ts";
import { MAX_LABEL } from "../../host-interface.ts";

/** `label` within the contract's limit, cut with `…`: the router refuses the whole menu for one longer. */
export const cutLabel = (label: string): string => cutAt(label, MAX_LABEL);
