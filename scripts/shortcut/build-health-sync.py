#!/usr/bin/env python3
"""
Builds the ready-made "Health Sync" shortcut for Apple's Shortcuts app (unsigned XML plist).

The shortcut reads Apple Health on the iPhone and POSTs plain text to the person's own link
(/api/ingest/apple-health?key=…), in the sections that src/lib/sources/apple/shortcut.ts reads:

  #steps / #energy / #exercise / #distance   grouped by day: start dates, then values
  #rhr / #hrv / #weight                      every sample: start dates, then values
  #sleep                                     every sample: starts, ends, then stages

The link is not in the file: Shortcuts asks for it once, while the shortcut is being added
(an import question). So one signed file serves everyone.

Usage (an iPhone accepts only a signed file; signing needs a Mac signed in to iCloud):
  python3 scripts/shortcut/build-health-sync.py "/tmp/Health Sync.shortcut"
  shortcuts sign --mode anyone --input "/tmp/Health Sync.shortcut" --output "public/shortcuts/health-sync.shortcut"

Health type names are the keys of ActionKit's WFHealthKitReadableSampleTypeToSampleTypeIdentifierDictionary
(iOS 26.1): "Steps", "Active Calories", "Exercise Time", "Walking + Running Distance",
"Resting Heart Rate", "Heart Rate Variability", "Weight", "Sleep".
"""
import plistlib
import sys
import uuid

VERSION = 1
DAYS = 8  # the oldest day of a grouped list is cut by the window; the server drops it
ISO = "yyyy-MM-dd'T'HH:mm:ssZZZZZ"
OBJ = "￼"


def new_id() -> str:
    return str(uuid.uuid4()).upper()


def out_ref(action_id: str, name: str, aggr=None) -> dict:
    ref = {"OutputUUID": action_id, "OutputName": name, "Type": "ActionOutput"}
    if aggr:
        ref["Aggrandizements"] = aggr
    return ref


def attachment(action_id: str, name: str) -> dict:
    return {"Value": out_ref(action_id, name), "WFSerializationType": "WFTextTokenAttachment"}


def token_string(parts: list) -> dict:
    """parts: plain strings and (action_id, output_name, aggrandizements|None) tuples."""
    text = ""
    attachments = {}
    for p in parts:
        if isinstance(p, str):
            text += p
        else:
            # Ranges count UTF-16 code units; every plain part here is in the BMP.
            attachments["{%d, 1}" % len(text)] = out_ref(*p)
            text += OBJ
    value = {"string": text}
    if attachments:
        value["attachmentsByRange"] = attachments
    return {"Value": value, "WFSerializationType": "WFTextTokenString"}


def date_format():
    return [{"Type": "WFDateFormatVariableAggrandizement", "WFDateFormatStyle": "Custom", "WFDateFormat": ISO, "WFISO8601IncludeTime": False}]


def find_samples(action_id: str, type_label: str, group_by_day: bool) -> dict:
    params = {
        "UUID": action_id,
        "WFContentItemFilter": {
            "Value": {
                "WFActionParameterFilterPrefix": 1,
                "WFContentPredicateBoundedDate": False,
                "WFActionParameterFilterTemplates": [
                    {
                        "Bounded": True,
                        "Operator": 4,
                        "Property": "Type",
                        "Removable": False,
                        "Values": {"Enumeration": {"Value": type_label, "WFSerializationType": "WFStringSubstitutableState"}},
                    },
                    {
                        "Bounded": True,
                        "Operator": 1001,  # is in the last
                        "Property": "Start Date",
                        "Removable": False,
                        "Values": {"Number": DAYS, "Unit": 16},  # 16 = days
                    },
                ],
            },
            "WFSerializationType": "WFContentPredicateTableTemplate",
        },
        "WFContentItemLimitEnabled": False,
        "WFContentItemSortProperty": "Start Date",
        "WFContentItemSortOrder": "Oldest First",
        "WFHKSampleFilteringFillMissing": False,
    }
    if group_by_day:
        params["WFHKSampleFilteringGroupBy"] = "Day"
    return {"WFWorkflowActionIdentifier": "is.workflow.actions.filter.health.quantity", "WFWorkflowActionParameters": params}


def details(action_id: str, source_id: str, prop: str, name: str) -> dict:
    return {
        "WFWorkflowActionIdentifier": "is.workflow.actions.properties.health.quantity",
        "WFWorkflowActionParameters": {
            "UUID": action_id,
            "CustomOutputName": name,
            "WFContentItemPropertyName": prop,
            "WFInput": attachment(source_id, "Health Samples"),
        },
    }


def comment(text: str) -> dict:
    return {"WFWorkflowActionIdentifier": "is.workflow.actions.comment", "WFWorkflowActionParameters": {"WFCommentActionText": text}}


# (section, Health type, grouped by day, short name for variables)
METRICS = [
    ("steps", "Steps", True, "Steps"),
    ("energy", "Active Calories", True, "Energy"),
    ("exercise", "Exercise Time", True, "Exercise"),
    ("distance", "Walking + Running Distance", True, "Distance"),
    ("rhr", "Resting Heart Rate", False, "RHR"),
    ("hrv", "Heart Rate Variability", False, "HRV"),
    ("weight", "Weight", False, "Weight"),
]


def build() -> dict:
    actions = []
    actions.append(
        comment(
            "Health Activities: отправляет данные из «Здоровья» (шаги, калории, минуты упражнений, пульс в покое, "
            "вариабельность, вес и сон за последнюю неделю) по вашей личной ссылке. Ничего здесь менять не нужно."
        )
    )
    link_id = new_id()
    link_index = len(actions)
    actions.append(
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.gettext",
            "WFWorkflowActionParameters": {"UUID": link_id, "CustomOutputName": "Link", "WFTextActionText": token_string([""])},
        }
    )

    body = [f"#ver {VERSION}\n"]
    for section, label, grouped, short in METRICS:
        find_id, start_id, value_id = new_id(), new_id(), new_id()
        actions.append(find_samples(find_id, label, grouped))
        actions.append(details(start_id, find_id, "Start Date", f"{short} Dates"))
        actions.append(details(value_id, find_id, "Value", f"{short} Values"))
        body += [f"#{section}\n", (start_id, f"{short} Dates", date_format()), "\n", (value_id, f"{short} Values", None), "\n"]

    sleep_id, s_start, s_end, s_value = new_id(), new_id(), new_id(), new_id()
    actions.append(find_samples(sleep_id, "Sleep", False))
    actions.append(details(s_start, sleep_id, "Start Date", "Sleep Starts"))
    actions.append(details(s_end, sleep_id, "End Date", "Sleep Ends"))
    actions.append(details(s_value, sleep_id, "Value", "Sleep Stages"))
    body += [
        "#sleep\n",
        (s_start, "Sleep Starts", date_format()),
        "\n",
        (s_end, "Sleep Ends", date_format()),
        "\n",
        (s_value, "Sleep Stages", None),
        "\n#end",
    ]

    text_id = new_id()
    actions.append(
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.gettext",
            "WFWorkflowActionParameters": {"UUID": text_id, "CustomOutputName": "Health Data", "WFTextActionText": token_string(body)},
        }
    )
    actions.append(
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
            "WFWorkflowActionParameters": {
                "UUID": new_id(),
                "Advanced": True,
                "ShowHeaders": False,
                "WFURL": token_string([(link_id, "Link", None)]),
                "WFHTTPMethod": "POST",
                "WFHTTPBodyType": "File",
                "WFFormValues": {"Value": {"WFDictionaryFieldValueItems": []}, "WFSerializationType": "WFDictionaryFieldValue"},
                "WFHTTPHeaders": {
                    "Value": {
                        "WFDictionaryFieldValueItems": [
                            {
                                "WFItemType": 0,
                                "WFKey": token_string(["Content-Type"]),
                                "WFValue": token_string(["text/plain; charset=utf-8"]),
                            }
                        ]
                    },
                    "WFSerializationType": "WFDictionaryFieldValue",
                },
                "WFRequestVariable": attachment(text_id, "Health Data"),
            },
        }
    )

    return {
        "WFWorkflowActions": actions,
        "WFWorkflowClientVersion": "2607.0.2",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowIcon": {"WFWorkflowIconGlyphNumber": 59754, "WFWorkflowIconStartColor": 4282601983},
        "WFWorkflowImportQuestions": [
            {
                "ActionIndex": link_index,
                "Category": "Parameter",
                "ParameterKey": "WFTextActionText",
                "Text": "Вставьте вашу личную ссылку из приложения Health Activities (кнопка «Установить команду» её уже скопировала)",
                "DefaultValue": "",
            }
        ],
        "WFWorkflowInputContentItemClasses": ["WFStringContentItem"],
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowTypes": [],
        "WFWorkflowHasShortcutInputVariables": False,
        "WFWorkflowHasOutputFallback": False,
        "WFQuickActionSurfaces": [],
    }


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "Health Sync.shortcut"
    with open(out, "wb") as f:
        plistlib.dump(build(), f, fmt=plistlib.FMT_XML)
    print(out)
