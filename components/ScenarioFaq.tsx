'use client';

import { ChevronDown } from 'lucide-react';
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';

const questions = [
  {
    question: 'How long does a session last?',
    answer: 'Each session ends automatically after 10 minutes; choose Start again to continue.',
  },
  {
    "question": "How do I start a conversation?",
    "answer": "Enter a sample patient name and an email you can access. Choose Talk to clinic reception and allow microphone access when your browser asks. Speak in English and describe what you need. You can mute the microphone or end the conversation with the voice controls."
  },
  {
    "question": "What should I say?",
    "answer": "Ask a general clinic question or describe an appointment preference without sharing medical records. For example: “What are the example clinic’s opening hours, and how should I prepare to request a routine visit?” You can clarify the type of administrative help you need."
  },
  {
    "question": "Are the clinic and appointment times real?",
    "answer": "The clinic is fictional and provides no medical care. Confirmed bookings use Cal.com to create real demo calendar events and may send email. The appointment card shows the server result. You can ask to check, reschedule or cancel your appointment."
  },
  {
    "question": "How do I find an appointment without a booking reference?",
    "answer": "Use the email from your booking and verify it with a short code during the call. Enter the code in the on-screen form; do not say it aloud. Once verified, ask the receptionist to find your appointments. A name or email alone does not grant access to someone else's appointment."
  },
  {
    "question": "Can I get medical advice or emergency help here?",
    "answer": "The assistant can answer general questions about the clinic and help you prepare for a visit. For a possible emergency, call 911 or seek emergency care directly. The assistant cannot contact a clinician or emergency service on your behalf."
  },
  {
    "question": "Can I change what I said?",
    "answer": "Choose Edit details to change the time, department, visit type, note or patient name. Verify a new email privately on screen. A time-only change moves the visit. For other changes, review the replacement before confirming. Cal.com may email both a new invitation and a cancellation. Keep original discards the proposal."
  },
  {
    "question": "What if my microphone does not work?",
    "answer": "Check that microphone access is allowed for this page and that the correct input device is selected in your browser or system settings. Make sure the microphone is not muted, then try Talk to clinic reception again."
  }
];

export function ScenarioFaq() {
  return (
    <DialogContent className="demo-inspector demo-faq-drawer">
      <DialogHeader className="demo-faq-heading">
        <DialogTitle>Frequently asked questions</DialogTitle>
        <DialogDescription>How to get started, what to ask, and what to expect.</DialogDescription>
      </DialogHeader>
      <div className="demo-faq-list">
        {questions.map(({ question, answer }) => (
          <details className="demo-faq-item" key={question}>
            <summary>
              <span>{question}</span>
              <ChevronDown className="demo-faq-chevron" size={16} aria-hidden="true" />
            </summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </DialogContent>
  );
}
