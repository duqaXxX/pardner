/**
 * `release-app.yml` must stay a workflow that can never hold the app's update signing key and never publish (app release in CI design,
 * sections 3 and 5). What that asks of its text is in `test/support/release-workflow-checks.ts`, shared with the iPhone's workflow.
 */
import { pinReleaseWorkflow } from "../../support/release-workflow-checks.ts";

pinReleaseWorkflow("release-app.yml", "macos-latest");
