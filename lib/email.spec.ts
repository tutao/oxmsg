import CFB from "cfb"
import o from "ospec"
import {Email} from "./email.js"
import {MessageFlags} from "./enums.js"
import {PropertyTags} from "./property_tags.js"
import {dateToFileTime} from "./utils/time.js"

const TOP_LEVEL_HEADER_SIZE = 32
const PROPERTY_ENTRY_SIZE = 16

function getPropertiesStream(msgBytes: Uint8Array): Uint8Array {
    const container = CFB.read(msgBytes, {type: "array"})
    const entry = CFB.find(container, "/__properties_version1.0")
    if (entry == null || entry.content == null) {
        throw new Error("Missing __properties_version1.0 stream")
    }
    return Uint8Array.from(entry.content as Uint8Array)
}

function readTopLevelProperties(msgBytes: Uint8Array): Map<number, DataView> {
    const stream = getPropertiesStream(msgBytes)
    const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength)
    const properties = new Map<number, DataView>()
    for (let offset = TOP_LEVEL_HEADER_SIZE; offset + PROPERTY_ENTRY_SIZE <= stream.byteLength; offset += PROPERTY_ENTRY_SIZE) {
        const id = view.getUint16(offset + 2, true)
        properties.set(id, new DataView(stream.buffer, stream.byteOffset + offset + 8, 8))
    }
    return properties
}

o.spec("Email timestamps and draft submit time", function () {
    o("draft omits PR_CLIENT_SUBMIT_TIME while setting MSGFLAG_UNSENT", function () {
        const created = new Date("2026-08-19T10:00:00.000Z")
        const modified = new Date("2026-08-19T12:30:00.000Z")

        const bytes = new Email(true)
            .subject("Draft subject")
            .bodyHtml("<html><body><p>Draft body</p></body></html>")
            .createdOn(created)
            .modifiedOn(modified)
            .msg()

        const props = readTopLevelProperties(bytes)
        o(props.has(PropertyTags.PR_CLIENT_SUBMIT_TIME.id)).equals(false)
        o(props.get(PropertyTags.PR_CREATION_TIME.id)!.getBigUint64(0, true)).equals(dateToFileTime(created))
        o(props.get(PropertyTags.PR_LAST_MODIFICATION_TIME.id)!.getBigUint64(0, true)).equals(dateToFileTime(modified))

        const flags = props.get(PropertyTags.PR_MESSAGE_FLAGS.id)!.getUint32(0, true)
        o((flags & MessageFlags.MSGFLAG_UNSENT) !== 0).equals(true)
    })

    o("non-draft writes PR_CLIENT_SUBMIT_TIME and custom timestamps", function () {
        const sent = new Date("2026-08-19T09:15:00.000Z")
        const created = new Date("2026-08-19T09:10:00.000Z")
        const modified = new Date("2026-08-19T09:20:00.000Z")

        const bytes = new Email(false)
            .subject("Sent subject")
            .bodyText("Sent body")
            .sentOn(sent)
            .createdOn(created)
            .modifiedOn(modified)
            .msg()

        const props = readTopLevelProperties(bytes)
        o(props.get(PropertyTags.PR_CLIENT_SUBMIT_TIME.id)!.getBigUint64(0, true)).equals(dateToFileTime(sent))
        o(props.get(PropertyTags.PR_CREATION_TIME.id)!.getBigUint64(0, true)).equals(dateToFileTime(created))
        o(props.get(PropertyTags.PR_LAST_MODIFICATION_TIME.id)!.getBigUint64(0, true)).equals(dateToFileTime(modified))

        const flags = props.get(PropertyTags.PR_MESSAGE_FLAGS.id)!.getUint32(0, true)
        o((flags & MessageFlags.MSGFLAG_UNSENT) !== 0).equals(false)
    })

    o("explicit timestamps produce identical __properties_version1.0 across builds", function () {
        const timestamp = new Date("2026-08-19T15:37:30.285Z")
        const build = () =>
            new Email(true)
                .subject("Same input")
                .bodyHtml("<html><body><p>Same input</p></body></html>")
                .createdOn(timestamp)
                .modifiedOn(timestamp)
                .msg()

        const firstProps = getPropertiesStream(build())
        const secondProps = getPropertiesStream(build())
        o(Array.from(firstProps)).deepEquals(Array.from(secondProps))
    })

    o("omitted timestamps default to current UTC time for non-drafts", function () {
        const before = dateToFileTime(new Date())
        const bytes = new Email(false).subject("Default timestamps").bodyText("Body").msg()
        const after = dateToFileTime(new Date())

        const props = readTopLevelProperties(bytes)
        for (const tag of [
            PropertyTags.PR_CLIENT_SUBMIT_TIME,
            PropertyTags.PR_CREATION_TIME,
            PropertyTags.PR_LAST_MODIFICATION_TIME,
        ]) {
            const value = props.get(tag.id)!.getBigUint64(0, true)
            o(value >= before && value <= after).equals(true)
        }
    })
})
