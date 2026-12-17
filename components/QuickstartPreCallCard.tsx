'use client';

import Image from 'next/image';
import { ArrowUpRight, CalendarCheck, CalendarClock, Loader2, MapPin, Mic, ShieldCheck } from 'lucide-react';
import { Button } from './ui/button';
import { Alert, AlertDescription } from './ui/alert';
import { UseCaseRequestLink } from './DemoFeedback';
import type { ScenarioPresentation } from '@/lib/presentation';
import type { ReactNode } from 'react';

const featureIcons = { calendarCheck: CalendarCheck, calendarClock: CalendarClock, mapPin: MapPin };

function ScenarioFeatures({ scenario }: { scenario: ScenarioPresentation }) {
  return (
    <section className="demo-features" aria-labelledby="clinic-examples">
      <h3 id="clinic-examples">{scenario.featuresHeading}</h3>
      <ul>
        {scenario.features.map(({ icon, title, example }) => {
          const Icon = featureIcons[icon];
          return (
            <li key={title}>
              <h4><Icon aria-hidden="true" />{title}</h4>
              <p>“{example}”</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function QuickstartPreCallCard({
  scenario,
  isLoading,
  disabled = false,
  error,
  onStart,
  onBuild,
  onRequestUseCase,
  bookingSetup,
  bookingEnabled,
}: {
  scenario: ScenarioPresentation;
  isLoading: boolean;
  disabled?: boolean;
  error: string | null;
  onStart: () => void;
  onRequestUseCase: () => void;
  onBuild: React.MouseEventHandler<HTMLButtonElement>;
  bookingSetup: ReactNode;
  bookingEnabled: boolean;
}) {
  return (
    <div className="clinic-entry-layout">
      <div className="clinic-hero">
        <section className="demo-welcome">
          <h2>{scenario.name}</h2>
          <p className="demo-lead">
            {bookingEnabled ? scenario.summary : 'Ask the AI receptionist about clinic hours, parking or how to prepare for a visit.'}
          </p>
          {bookingSetup}
          <div className="demo-welcome-actions">
            <Button
              size="lg"
              disabled={isLoading || disabled}
              aria-busy={isLoading}
              onClick={onStart}
            >
              {isLoading ? (
                <Loader2 className="animate-spin" data-icon="inline-start" />
              ) : (
                <Mic data-icon="inline-start" />
              )}
              {isLoading ? 'Connecting…' : scenario.startLabel}
            </Button>
            <Button size="lg" variant="outline" onClick={onBuild}>
              Build Now <ArrowUpRight aria-hidden="true" data-icon="inline-end" />
            </Button>
          </div>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {bookingEnabled && <p className="demo-note">Bookings create real calendar events and may send email.</p>}
        </section>
        <Image className="clinic-illustration" src="/clinic-voice.webp" width={1240} height={920} alt="" preload />
      </div>
      {bookingEnabled && <ScenarioFeatures scenario={scenario} />}
      <footer className="clinic-entry-footer">
        <p>
          <ShieldCheck aria-hidden="true" />
          <span>Fictional clinic. No medical care is provided. Microphone required for the 10-minute call.</span>
        </p>
        <UseCaseRequestLink onOpen={onRequestUseCase} />
      </footer>
    </div>
  );
}
