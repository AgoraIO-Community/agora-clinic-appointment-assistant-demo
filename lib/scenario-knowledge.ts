// Public reference only. Keep private records, live inventory and business actions out of this module.
export const SCENARIO_KNOWLEDGE = {
  "clinic": "Agora Family Clinic",
  "hours": "Monday through Friday, 9 AM to 5 PM, U.S. Eastern Time",
  "timezone": "America/New_York",
  "address": "120 Maple Street, Boston, MA 02110, United States",
  "parking": "Free parking behind the clinic. Step-free access is available at the main entrance.",
  "policy": "Adult care and Pediatrics each offer initial and follow-up visits. Prescription, test-result and billing questions need the clinic team. This assistant cannot place emergency calls or transfer to a person.",
  "doctors": [
    {
      "name": "Dr. Maya Bennett",
      "department": "Adult care"
    },
    {
      "name": "Dr. Daniel Brooks",
      "department": "Adult care"
    },
    {
      "name": "Dr. Sofia Patel",
      "department": "Pediatrics"
    }
  ],
  "source": {
    "kind": "Fictional clinic reception reference",
    "revision": "2026-11-05",
    "scope": "General clinic information only; no patient records, schedules or clinical assessment are included."
  },
  "timeZone": "America/New_York",
  "departmentGuide": {
    "adult": "Adult care handles general outpatient appointments for adults.",
    "pediatrics": "Pediatrics handles general outpatient appointments for children under eighteen."
  },
  "preparation": [
    "A short description of the visit goal and questions",
    "A current medication list for the clinician, not for reading into this call",
    "Relevant referral or visit documents if the clinic requests them",
    "Insurance or payment questions to check with the clinic; no coverage or price can be confirmed here"
  ],
  "emergencyGuidance": "For a possible immediate threat to life or safety, advise calling 911 or the local emergency number now. This assistant cannot place a call or dispatch help.",
  "hoursBoundary": "Monday through Friday office hours are general reception hours, not a doctor's availability. Only the returned Cal.com openings establish bookable appointment start times."
} as const;
