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
    "answer": "Choose Talk to clinic reception and allow microphone access when your browser asks. Speak in English and describe what you need. You can mute the microphone or end the conversation with the voice controls."
  },
  {
    "question": "What should I say?",
    "answer": "Ask a general clinic question or describe an appointment preference without sharing medical records. For example: “What are the example clinic’s opening hours, and how should I prepare to request a routine visit?” You can clarify the type of administrative help you need."
  },
  {
    "question": "Are the clinic and appointment times real?",
    "answer": "Agora Family Clinic and its schedule are fictional. You can book or reschedule a sample appointment and review its card in the conversation. To look up a visit in a later call, give the sample patient name and original date and time. Use the booking reference and sample last name if needed. The front desk handles cancellations."
  },
  {
    "question": "Can I get medical advice or emergency help here?",
    "answer": "The assistant can answer general questions about the clinic and help you prepare for a visit. For a possible emergency, call 911 or seek emergency care directly. The assistant cannot contact a clinician or emergency service on your behalf."
  },
  {
    "question": "Can I change what I said?",
    "answer": "Yes. Correct any detail before confirmation. After booking, ask to change the time or start a separate booking. The card shows the current appointment details."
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
