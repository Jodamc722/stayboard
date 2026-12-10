'use client'
// REMEMBER THE LAST TAB, PER PERSON (Lighthouse revamp PR 5). Writes a cookie the server reads when /buildings is opened
// with no ?v=, so Bernadette comes back to Fix next and Jon to Buildings, each as they left it. The name carries the
// first 8 characters of the person's id, so two people on one office computer keep their own.
import { useEffect } from 'react'

export function RememberTab({ name, value }: { name: string; value: string }) {
  useEffect(() => {
    try { document.cookie = name + '=' + encodeURIComponent(value) + '; path=/buildings; max-age=31536000; samesite=lax' } catch { /* blocked */ }
  }, [name, value])
  return null
}
