// The browser's own speech tools. TypeScript has no types for speech recognition.
const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition

export const canListen = Boolean(Recognition)

/** Listens for one sentence. onText gets the guess so far, many times; onEnd gets the final words once, or '' after cancel. */
export function listen({ onText, onEnd }: { onText: (text: string) => void; onEnd: (text: string) => void }) {
  let heard = ''
  const recognition = new Recognition()
  recognition.lang = 'en-IN' // understands Indian English and most Hinglish
  recognition.interimResults = true
  recognition.onresult = (e: any) => {
    // Desktop Chrome splits a sentence into pieces; Android repeats the whole sentence so far in each one.
    heard = [...e.results].map(r => r[0].transcript).reduce((all, piece) => (piece.startsWith(all) ? piece : all + piece), '')
    onText(heard)
  }
  recognition.onend = () => onEnd(heard)
  recognition.start()
  return {
    finish: () => recognition.stop(),
    cancel: () => {
      recognition.onresult = null
      heard = ''
      recognition.abort()
    },
  }
}

export function speak(text: string) {
  speechSynthesis.cancel()
  const words = new SpeechSynthesisUtterance(text)
  words.lang = /[\u0900-\u097F]/.test(text) ? 'hi-IN' : 'en-IN'
  speechSynthesis.speak(words)
}
