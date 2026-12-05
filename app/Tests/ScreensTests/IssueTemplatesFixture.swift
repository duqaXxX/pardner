// The bot's answer to `issue-templates` as `offered()` of `src/core/github/issue-templates.ts` printed it for the fixtures of `test/support/issue-templates.ts`
// (synthetic content; run on 2026-12-05 at the commit that holds the bot's side), with a locked form added as the bot sends one (`locked`, no `fields`).
enum IssueTemplatesFixture {
    static let bug = #"""
    {"file":"bug.yml","oid":"43aae771f664ed09c0da0224af864380addec2ba","kind":"form","name":"Bug report","description":"Something differs from what the docs say.","fields":[
    {"index":0,"type":"markdown","label":"","description":"","required":false,"value":"This repository is public. Leave out tokens and real ids,\npaths from your machine: replace them with placeholders.\n"},
    {"index":1,"type":"input","id":"version","label":"Version or commit","description":"The output of `tool --version`, or the commit you installed from.","required":true,"placeholder":"1.2.3, or 79fc27b"},
    {"index":2,"type":"input","id":"platform","label":"Platform","description":"","required":false,"value":"macOS"},
    {"index":3,"type":"textarea","id":"steps","label":"What you did","description":"","required":true,"placeholder":"1. `run it`\n2. A file attached\n"},
    {"index":4,"type":"textarea","id":"actual","label":"What happened","description":"The reply, and any line from the log.","required":false,"render":"text"},
    {"index":5,"type":"textarea","id":"notes","label":"Notes","description":"","required":false},
    {"index":6,"type":"checkboxes","label":"Before you submit","description":"","required":false,"options":[{"label":"This issue holds no token, real id or personal path.","required":true}]}]}
    """#
    static let feature = #"""
    {"file":"feature.yml","oid":"b392cb472c9c180e66ed3e604a64cf9e0e324f92","kind":"form","name":"Feature request","description":"Suggest something new.","title":"Feature: ","fields":[
    {"index":0,"type":"dropdown","id":"area","label":"Area","description":"","required":true,"options":["Core","App","Docs"],"multiple":false,"default":1},
    {"index":1,"type":"dropdown","id":"kinds","label":"Kinds","description":"","required":false,"options":["Small","Large","Other"],"multiple":true},
    {"index":2,"type":"textarea","id":"why","label":"Why","description":"","required":false,"value":"Because"}]}
    """#
    static let question = #"""
    {"file":"question.md","oid":"70907780cad5376f2ee69b7a34d0d10e04a85820","kind":"markdown","name":"Question","description":"Ask how something works.","title":"[Question] ","body":"## Your question\n\nSay what you tried.\n"}
    """#
    static let locked = #"""
    {"file":"upload form & more.yml","oid":"1111111111111111111111111111111111111111","kind":"form","name":"Needs a file","description":"","locked":"upload"}
    """#
    static let contact = #"{"name":"Report a security vulnerability","url":"https://example.com/security/advisories/new","about":"Privately, never in a public issue (see SECURITY.md)."}"#

    static func list(_ templates: [String] = [bug, feature, question], blank: String = #"{"allowed":true,"maintainersOnly":true}"#, contacts: [String] = [contact], repository: String? = "alice/demo") -> String {
        #"{"blank":\#(blank),"contacts":[\#(contacts.joined(separator: ","))],"templates":[\#(templates.joined(separator: ","))],"repository":\#(repository.map { "\"\($0)\"" } ?? "null")}"#
    }
}
