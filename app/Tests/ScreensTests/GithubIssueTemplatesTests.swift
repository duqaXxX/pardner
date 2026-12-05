// The rules of the New issue window's templates (issue templates design, sections 3 and 5) that need no window: the bot's answer decoded as it was sent, when the window
// offers a chooser, what an issue form's answers are and when they are enough, the address a locked row opens. The form's use of them is in GithubIssueTemplateFormTests.
import Foundation
@testable import Screens
import XCTest

final class GithubIssueTemplatesTests: XCTestCase {
    private func read(_ json: String = IssueTemplatesFixture.list()) throws -> IssueTemplates { try XCTUnwrap(IssueTemplates.read(Data(json.utf8))) }
    /// `text` with `old` written as `new`; the swap must find its place, or the test would pass on the fixture unchanged.
    private func swap(_ text: String, _ old: String, _ new: String, line: UInt = #line) -> String {
        XCTAssertTrue(text.contains(old), "the fixture holds \(old)", line: line)
        return text.replacingOccurrences(of: old, with: new)
    }

    private func template(_ file: String) throws -> IssueTemplate { try XCTUnwrap(read().templates.first { $0.file == file }) }

    // MARK: the answer

    func testTheBotsAnswerIsDecodedInGithubsOrderWithEveryFieldItSent() throws {
        let list = try read()
        XCTAssertEqual(list.templates.map(\.file), ["bug.yml", "feature.yml", "question.md"])
        XCTAssertEqual(list.templates.map(\.kind), [.form, .form, .markdown])
        XCTAssertEqual(list.blank, .init(allowed: true, maintainersOnly: true))
        XCTAssertEqual(list.contacts, [.init(name: "Report a security vulnerability", url: "https://example.com/security/advisories/new", about: "Privately, never in a public issue (see SECURITY.md).")])
        XCTAssertEqual(list.repository, "alice/demo")
        let bug = try template("bug.yml")
        XCTAssertEqual(bug.fields?.map(\.kind), [.markdown, .input, .input, .textarea, .textarea, .textarea, .checkboxes])
        XCTAssertEqual(bug.fields?.map(\.index), Array(0...6), "the element's place in the template's body")
        XCTAssertEqual(bug.fields?[0].value, "This repository is public. Leave out tokens and real ids,\npaths from your machine: replace them with placeholders.\n", "a note's text")
        XCTAssertEqual(bug.fields?[1].placeholder, "1.2.3, or 79fc27b")
        XCTAssertEqual(bug.fields?[1].required, true)
        XCTAssertEqual(bug.fields?[2].value, "macOS")
        XCTAssertEqual(bug.fields?[6].boxes, [.init(label: "This issue holds no token, real id or personal path.", required: true)])
        let feature = try template("feature.yml")
        XCTAssertEqual(feature.title, "Feature: ")
        XCTAssertEqual(feature.fields?[0].options, ["Core", "App", "Docs"])
        XCTAssertEqual(feature.fields?[0].preselected, 1)
        XCTAssertEqual(feature.fields?.map(\.multiple), [false, true, false], "a dropdown always says whether it takes several")
        XCTAssertEqual(try template("question.md").body, "## Your question\n\nSay what you tried.\n")
        XCTAssertNil(try template("question.md").fields)
    }

    func testALockedTemplateHasNoFieldsAndAnAnswerWithAnUnknownTypeOrNoShapeIsNoAnswer() throws {
        let locked = try XCTUnwrap(read(IssueTemplatesFixture.list([IssueTemplatesFixture.locked])).templates.first)
        XCTAssertEqual(locked.locked, "upload")
        XCTAssertNil(locked.fields)
        let size = try XCTUnwrap(read(IssueTemplatesFixture.list([swap(IssueTemplatesFixture.locked, "upload", "size")])).templates.first)
        XCTAssertEqual(size.locked, "size")
        let unknown = swap(IssueTemplatesFixture.bug, #""type":"input""#, #""type":"slider""#)
        XCTAssertNil(IssueTemplates.read(Data(IssueTemplatesFixture.list([unknown]).utf8)), "a field the app cannot draw: today's window, not a form missing a field")
        XCTAssertNil(IssueTemplates.read(Data("not json".utf8)))
        XCTAssertNil(IssueTemplates.read(Data("{}".utf8)))
    }

    func testTheWindowOffersAChooserOnlyWhenThereIsSomethingToChooseFrom() throws {
        XCTAssertTrue(try read().offers)
        XCTAssertTrue(try read(IssueTemplatesFixture.list([])).offers, "the contact links alone")
        XCTAssertTrue(try read(IssueTemplatesFixture.list([IssueTemplatesFixture.question], contacts: [])).offers)
        XCTAssertFalse(try read(IssueTemplatesFixture.list([], contacts: [])).offers, "no template, no link: today's window")
    }

    // MARK: the locked row's address

    func testALockedRowOpensGithubsPageOfItsFileWithTheNameEncoded() throws {
        let locked = try XCTUnwrap(read(IssueTemplatesFixture.list([IssueTemplatesFixture.locked])).templates.first)
        XCTAssertEqual(locked.githubAddress(repository: "alice/demo")?.absoluteString, "https://github.com/alice/demo/issues/new?template=upload%20form%20%26%20more.yml")
        XCTAssertNil(locked.githubAddress(repository: nil), "no repository named: no link")
        XCTAssertNil(locked.githubAddress(repository: "alice"))
        XCTAssertNil(locked.githubAddress(repository: "alice/demo/extra"))
        XCTAssertNil(locked.githubAddress(repository: "/demo"))
    }

    // MARK: the answers

    func testAFormStartsWithItsValuesItsPreselectedOptionsAndNothingTicked() throws {
        let bug = try template("bug.yml"), feature = try template("feature.yml")
        let a = IssueFormAnswers(bug), b = IssueFormAnswers(feature)
        let fields = try XCTUnwrap(bug.fields), options = try XCTUnwrap(feature.fields)
        XCTAssertEqual(a.text(fields[2]), "macOS", "an input's value")
        XCTAssertEqual(a.text(fields[1]), "")
        XCTAssertFalse(a.isTicked(fields[6], at: 0))
        XCTAssertEqual(b.text(options[0]), "App", "the dropdown's default is its option 1")
        XCTAssertEqual(b.text(options[2]), "Because", "a textarea's value")
        XCTAssertEqual(options[1].options.indices.map { b.isTicked(options[1], at: $0) }, [false, false, false])
    }

    func testAMultipleDropdownStartsWithItsDefaultTicked() throws {
        let feature = try XCTUnwrap(read(IssueTemplatesFixture.list([swap(IssueTemplatesFixture.feature, #""multiple":true"#, #""multiple":true,"default":2"#)])).templates.first)
        let kinds = try XCTUnwrap(feature.fields?[1]), answers = IssueFormAnswers(feature)
        XCTAssertEqual(kinds.options.indices.map { answers.isTicked(kinds, at: $0) }, [false, false, true])
        XCTAssertEqual(answers.wire(feature)["1"] as? [String], ["Other"])
    }

    func testAnUnsetOrOutOfRangeDefaultSelectsNothing() throws {
        let unset = swap(IssueTemplatesFixture.feature, #","default":1"#, ""), range = swap(IssueTemplatesFixture.feature, #""default":1"#, #""default":3"#)
        for json in [unset, range] {
            let feature = try XCTUnwrap(read(IssueTemplatesFixture.list([json])).templates.first)
            XCTAssertEqual(IssueFormAnswers(feature).text(try XCTUnwrap(feature.fields?[0])), "", json)
        }
    }

    func testCreateWaitsForEveryRequiredFieldAndEachRequiredOption() throws {
        let bug = try template("bug.yml"), fields = try XCTUnwrap(bug.fields)
        var answers = IssueFormAnswers(bug)
        XCTAssertFalse(answers.isComplete(bug), "nothing required answered")
        answers.set("1.2.3", for: fields[1])
        answers.set("   \n ", for: fields[3])
        XCTAssertFalse(answers.isAnswered(fields[3]), "blanks are no answer")
        answers.set("1. run it", for: fields[3])
        XCTAssertFalse(answers.isComplete(bug), "the required option of the checkboxes is not ticked, though the group itself is not required")
        answers.set(true, for: fields[6], at: 0)
        XCTAssertTrue(answers.isComplete(bug))
        answers.set(false, for: fields[6], at: 0)
        XCTAssertFalse(answers.isComplete(bug), "unticked again")
    }

    /// The bot decides with JavaScript's `trim()` (`issue-body.ts`): ECMAScript's WhiteSpace and LineTerminator, which is not Foundation's set. Cross-checked against the bot's
    /// `buildBody` on 2026-12-05 for these characters.
    func testARequiredTextIsBlankForTheCharactersJavaScriptTrimsAndNoOthers() throws {
        let bug = try template("bug.yml"), version = try XCTUnwrap(bug.fields?[1])
        for (name, blank) in [("BOM", "\u{FEFF}"), ("no-break space", "\u{00A0}"), ("ideographic space", "\u{3000}"), ("line separator", "\u{2028}"), ("paragraph separator", "\u{2029}"),
                              ("tab, vertical tab, form feed", "\t\u{0B}\u{0C}"), ("line feed, carriage return", "\n\r"), ("en quad to hair space", "\u{2000}\u{200A}"), ("ogham space", "\u{1680}"),
                              ("narrow no-break space, medium mathematical space", "\u{202F}\u{205F}"), ("a mix", "\u{FEFF} \u{00A0}\n")] {
            var answers = IssueFormAnswers(bug)
            answers.set(blank, for: version)
            XCTAssertFalse(answers.isAnswered(version), "\(name) alone is no answer")
            answers.set("\(blank)1\(blank)", for: version)
            XCTAssertTrue(answers.isAnswered(version), "\(name) around a letter is an answer")
        }
        for (name, kept) in [("next line", "\u{0085}"), ("zero width space", "\u{200B}"), ("zero width joiner", "\u{200D}"), ("word joiner", "\u{2060}"), ("Mongolian vowel separator", "\u{180E}")] {
            var answers = IssueFormAnswers(bug)
            answers.set(kept, for: version)
            XCTAssertTrue(answers.isAnswered(version), "\(name) is not a blank to JavaScript, so it is an answer")
        }
    }

    /// The menu's rows are tagged by place, so that the row for no choice and an option written "" (or twice) are never one row.
    func testADropdownWithAnEmptyOrRepeatedOptionKeepsEachRowApart() throws {
        let json = swap(IssueTemplatesFixture.feature, #""options":["Core","App","Docs"]"#, #""options":["","App","App"]"#)
        let feature = try XCTUnwrap(IssueTemplates.read(Data(IssueTemplatesFixture.list([json]).utf8))?.templates.first)
        let area = try XCTUnwrap(feature.fields?[0])
        var answers = IssueFormAnswers(feature)
        XCTAssertEqual(answers.choice(area), 1, "the preselected option's place")
        XCTAssertEqual(answers.text(area), "App")
        answers.choose(0, for: area)
        XCTAssertEqual(answers.text(area), "", "the empty option sends the empty answer, which the bot reads as none")
        XCTAssertNil(answers.choice(area), "and reads as the row for none")
        XCTAssertFalse(answers.isAnswered(area), "a required dropdown on an empty option has no choice")
        answers.choose(2, for: area)
        XCTAssertEqual(answers.text(area), "App")
        XCTAssertEqual(answers.choice(area), 1, "the same value as the first row of it")
        XCTAssertTrue(answers.isAnswered(area))
        answers.choose(nil, for: area)
        XCTAssertEqual(answers.text(area), "")
        answers.choose(7, for: area)
        XCTAssertEqual(answers.text(area), "", "a place outside the options is no choice")
    }

    func testARequiredGroupNeedsOneTickAndARequiredDropdownAChoice() throws {
        let required = swap(IssueTemplatesFixture.bug, #""label":"Before you submit","description":"","required":false"#, #""label":"Before you submit","description":"","required":true"#)
        let group = swap(required, #""options":[{"label":"This issue holds no token, real id or personal path.","required":true}]"#, #""options":[{"label":"A","required":false},{"label":"B","required":false}]"#)
        let bug = try XCTUnwrap(read(IssueTemplatesFixture.list([group])).templates.first)
        let box = try XCTUnwrap(bug.fields?[6])
        var answers = IssueFormAnswers(bug)
        XCTAssertFalse(answers.isAnswered(box), "the group is required: one tick")
        answers.set(true, for: box, at: 1)
        XCTAssertTrue(answers.isAnswered(box))
        let feature = try XCTUnwrap(read(IssueTemplatesFixture.list([swap(IssueTemplatesFixture.feature, #","default":1"#, "")])).templates.first)
        let area = try XCTUnwrap(feature.fields?[0])
        var chosen = IssueFormAnswers(feature)
        XCTAssertFalse(chosen.isAnswered(area), "no default and a required dropdown: a choice is needed")
        chosen.set("Docs", for: area)
        XCTAssertTrue(chosen.isAnswered(area))
        let many = swap(IssueTemplatesFixture.feature, #""label":"Kinds","description":"","required":false"#, #""label":"Kinds","description":"","required":true"#)
        let kinds = try XCTUnwrap(read(IssueTemplatesFixture.list([many])).templates.first?.fields?[1])
        var picked = IssueFormAnswers(try XCTUnwrap(read(IssueTemplatesFixture.list([many])).templates.first))
        XCTAssertFalse(picked.isAnswered(kinds), "a required multiple dropdown needs one value")
        picked.set(true, for: kinds, at: 2)
        XCTAssertTrue(picked.isAnswered(kinds))
    }

    func testAnOptionalFieldLeftEmptyIsEnoughAndANoteNeedsNothing() throws {
        let feature = try template("feature.yml")
        XCTAssertTrue(IssueFormAnswers(feature).isComplete(feature), "the required dropdown has its default, the rest is optional")
        let bug = try template("bug.yml")
        XCTAssertTrue(IssueFormAnswers(bug).isAnswered(try XCTUnwrap(bug.fields?[0])))
        XCTAssertEqual(bug.questions.map(\.index), Array(1...6), "a note is no question")
    }

    func testTheAnswersGoByDecimalIndexAsAStringTheChosenValuesOrATickForEachOption() throws {
        let bug = try template("bug.yml"), feature = try template("feature.yml")
        var a = IssueFormAnswers(bug)
        a.set("1.2.3", for: try XCTUnwrap(bug.fields?[1]))
        a.set("steps", for: try XCTUnwrap(bug.fields?[3]))
        a.set(true, for: try XCTUnwrap(bug.fields?[6]), at: 0)
        let wire = a.wire(bug)
        XCTAssertEqual(Set(wire.keys), ["1", "2", "3", "4", "5", "6"], "no key for the note")
        XCTAssertEqual(wire["1"] as? String, "1.2.3")
        XCTAssertEqual(wire["2"] as? String, "macOS")
        XCTAssertEqual(wire["4"] as? String, "", "an empty answer is sent as one: the bot writes _No response_")
        XCTAssertEqual(wire["6"] as? [Bool], [true])
        var b = IssueFormAnswers(feature)
        b.set(true, for: try XCTUnwrap(feature.fields?[1]), at: 2)
        b.set(true, for: try XCTUnwrap(feature.fields?[1]), at: 0)
        let chosen = b.wire(feature)
        XCTAssertEqual(chosen["0"] as? String, "App")
        XCTAssertEqual(chosen["1"] as? [String], ["Small", "Other"], "the values, in the template's order")
        let json = String(decoding: try JSONSerialization.data(withJSONObject: chosen, options: .sortedKeys), as: UTF8.self)
        XCTAssertEqual(json, #"{"0":"App","1":["Small","Other"],"2":"Because"}"#)
        let ticks = String(decoding: try JSONSerialization.data(withJSONObject: wire, options: .sortedKeys), as: UTF8.self)
        XCTAssertTrue(ticks.contains(#""6":[true]"#), "booleans, not 0 and 1: \(ticks)")
    }

    func testATickOutsideTheOptionsChangesNothing() throws {
        let bug = try template("bug.yml"), box = try XCTUnwrap(bug.fields?[6])
        var a = IssueFormAnswers(bug)
        a.set(true, for: box, at: 5)
        a.set(true, for: box, at: -1)
        XCTAssertEqual(a, IssueFormAnswers(bug))
        XCTAssertFalse(a.isTicked(box, at: 5))
    }
}
