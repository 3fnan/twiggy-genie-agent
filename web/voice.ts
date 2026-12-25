// The browser's own speech tools. TypeScript has no types for speech recognition.
const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition

export const canListen = Boolean(Recognition)

/** Listens for one sentence. Returns a function that stops listening. */
export function listen({ onText, onEnd }: { onText: (text: string) => void; onEnd: () => void }): () => void {
  const recognition = new Recognition()
  recognition.lang = 'en-IN' // understands Indian English and most Hinglish
  recognition.onresult = (e: any) => onText(e.results[0][0].transcript)
  recognition.onend = onEnd
  recognition.start()
  return () => recognition.abort()
}

export function speak(text: string) {
  speechSynthesis.cancel()
  const words = new SpeechSynthesisUtterance(text)
  words.lang = /[\u0900-\u097F]/.test(text) ? 'hi-IN' : 'en-IN'
  speechSynthesis.speak(words)
}
