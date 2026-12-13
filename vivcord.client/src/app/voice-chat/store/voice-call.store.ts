import { computed, inject } from '@angular/core';
import {
  patchState,
  signalStore,
  withComputed,
  withMethods,
  withProps,
  withState,
} from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { tapResponse } from '@ngrx/operators';
import { EMPTY, exhaustMap, from, pipe, switchMap } from 'rxjs';
import { environment } from '@environments/environment';
import { VoiceCallApiService } from '../service/voice-call-api.service';
import { LiveKitService } from '../service/live-kit.service';

export interface VoiceCallPayload {
  conversationId: string | null;
  title: string;
}

interface VoiceCallState {
  isStartingCall: boolean;
  error: string | null;
}

const initialState: VoiceCallState = {
  isStartingCall: false,
  error: null,
};

/**
 * Global root store for initiating and ending voice calls across Direct and Group hubs.
 * Uses `providedIn: 'root'` because an active LiveKit call persists across route navigation.
 */
export const VoiceCallStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  withProps(() => ({
    _voiceCallApi: inject(VoiceCallApiService),
    _livekit: inject(LiveKitService),
  })),
  withComputed(({ _livekit }) => ({
    isCallActive: computed(() => _livekit.isConnected()),
  })),
  withMethods(store => ({
    /**
     * `exhaustMap` ignores duplicate clicks while a call initiation or disconnect is in flight.
     */
    toggleCall: rxMethod<VoiceCallPayload>(
      pipe(
        exhaustMap(({ conversationId, title }) => {
          if (store._livekit.isConnected()) {
            return from(store._livekit.disconnect()).pipe(
              tapResponse({
                next: () => patchState(store, { error: null }),
                error: err => {
                  console.error('[VoiceCallStore] Disconnect failed:', err);
                  patchState(store, { error: 'Failed to disconnect call' });
                },
              })
            );
          }

          if (!conversationId) {
            return EMPTY;
          }

          patchState(store, { isStartingCall: true, error: null });

          return store._voiceCallApi.initiateCall(conversationId).pipe(
            switchMap(({ roomId, token }) =>
              from(store._livekit.connect(environment.liveKitUrl, token, roomId, title))
            ),
            tapResponse({
              next: () => patchState(store, { error: null }),
              error: err => {
                console.error('[VoiceCallStore] Voice call failed:', err);
                patchState(store, { error: 'Failed to start voice call' });
              },
              finalize: () => patchState(store, { isStartingCall: false }),
            })
          );
        })
      )
    ),
  }))
);
