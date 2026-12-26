//! Records what one program plays, and nothing else on the PC, to a file of plain samples.

use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::mem::ManuallyDrop;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::thread::JoinHandle;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::StructuredStorage::{PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0};
use windows::Win32::System::Com::{BLOB, COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize};
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
use windows::Win32::System::Variant::VT_BLOB;
use windows::core::{Interface, Ref, implement};

/// Samples a second, of two channels of 32-bit floats.
pub const RATE: u32 = 48_000;
const FRAME: usize = 8;
/// A hole in the sound longer than this is filled with silence, so what comes after stays in its place.
const HOLE: u64 = RATE as u64 / 50;

/// A program's sound being recorded. Its file is deleted with it.
pub struct Sound {
  pub path: PathBuf,
  stop: Arc<AtomicBool>,
  thread: Option<JoinHandle<Result<Option<f64>, String>>>,
}

impl Sound {
  /// Returns once it is recording.
  pub fn start(process: u32, path: &Path) -> Result<Self, String> {
    let stop = Arc::new(AtomicBool::new(false));
    let (ready, on) = channel();
    let thread = std::thread::spawn({
      let (stop, path) = (stop.clone(), path.to_path_buf());
      move || record(process, &path, &stop, &ready)
    });
    let mut sound = Self { path: path.to_path_buf(), stop, thread: Some(thread) };
    match on.recv_timeout(Duration::from_secs(5)) {
      Ok(()) => Ok(sound),
      Err(_) => Err(sound.finish().err().unwrap_or_else(|| "Windows didn't answer.".into())),
    }
  }

  /// Stops, and says when the first sample was played, in seconds since 1970. None: nothing was played at all.
  pub fn finish(&mut self) -> Result<Option<f64>, String> {
    self.stop.store(true, Ordering::Relaxed);
    match self.thread.take() {
      Some(t) => t.join().map_err(|_| "Recording the sound failed.".to_string())?,
      None => Ok(None),
    }
  }
}

impl Drop for Sound {
  fn drop(&mut self) {
    let _ = self.finish();
    let _ = fs::remove_file(&self.path);
  }
}

#[implement(IActivateAudioInterfaceCompletionHandler)]
struct Activated(Sender<()>);

impl IActivateAudioInterfaceCompletionHandler_Impl for Activated_Impl {
  fn ActivateCompleted(&self, _: Ref<IActivateAudioInterfaceAsyncOperation>) -> windows::core::Result<()> {
    let _ = self.0.send(());
    Ok(())
  }
}

fn client(process: u32) -> Result<IAudioClient, String> {
  let mut of = AUDIOCLIENT_ACTIVATION_PARAMS {
    ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
    Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
      ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS { TargetProcessId: process, ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE },
    },
  };
  // Never dropped: that would have Windows free `of`, which is on the stack.
  let params = ManuallyDrop::new(PROPVARIANT {
    Anonymous: PROPVARIANT_0 {
      Anonymous: ManuallyDrop::new(PROPVARIANT_0_0 {
        vt: VT_BLOB,
        Anonymous: PROPVARIANT_0_0_0 { blob: BLOB { cbSize: size_of_val(&of) as u32, pBlobData: (&raw mut of).cast() } },
        ..Default::default()
      }),
    },
  });
  let (done, wait) = channel();
  let handler: IActivateAudioInterfaceCompletionHandler = Activated(done).into();
  let format = WAVEFORMATEX { wFormatTag: 3, nChannels: 2, nSamplesPerSec: RATE, nAvgBytesPerSec: RATE * FRAME as u32, nBlockAlign: FRAME as u16, wBitsPerSample: 32, cbSize: 0 };
  // SAFETY: `params` and `of` outlive the call, which copies them, and the results are checked before they are used.
  unsafe {
    let asked = ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, &IAudioClient::IID, Some(&*params), &handler).map_err(|e| e.message())?;
    wait.recv_timeout(Duration::from_secs(4)).map_err(|_| "Windows didn't answer.")?;
    let (mut result, mut got) = (Default::default(), None);
    asked.GetActivateResult(&mut result, &mut got).map_err(|e| e.message())?;
    result.ok().map_err(|e| e.message())?;
    let client: IAudioClient = got.ok_or("Windows gave nothing to record from.")?.cast().map_err(|e| e.message())?;
    // Two seconds of room, for when the PC is too busy to read it at once.
    client.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM, 20_000_000, 0, &format, None).map_err(|e| e.message())?;
    Ok(client)
  }
}

fn record(process: u32, path: &Path, stop: &AtomicBool, ready: &Sender<()>) -> Result<Option<f64>, String> {
  // SAFETY: paired with the call below, on the same thread, once everything made in between is gone.
  let com = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
  let out = listen(process, path, stop, ready);
  if com.is_ok() {
    unsafe { CoUninitialize() };
  }
  out
}

fn listen(process: u32, path: &Path, stop: &AtomicBool, ready: &Sender<()>) -> Result<Option<f64>, String> {
  let client = client(process)?;
  let mut file = BufWriter::new(File::create(path).map_err(|e| e.to_string())?);
  let clock = Clock::now();
  let mut first: Option<f64> = None;
  let mut written = 0u64;
  // SAFETY: each buffer is read only between GetBuffer and ReleaseBuffer, for as many samples as GetBuffer says.
  unsafe {
    let reader: IAudioCaptureClient = client.GetService().map_err(|e| e.message())?;
    client.Start().map_err(|e| e.message())?;
    let _ = ready.send(());
    loop {
      // Read first and then looked at, so what was played up to the stop is all there.
      let last = stop.load(Ordering::Relaxed);
      while reader.GetNextPacketSize().map_err(|e| e.message())? > 0 {
        let (mut data, mut frames, mut flags, mut at) = (std::ptr::null_mut(), 0, 0, 0);
        reader.GetBuffer(&mut data, &mut frames, &mut flags, None, Some(&mut at)).map_err(|e| e.message())?;
        let bytes = frames as usize * FRAME;
        let untimed = at == 0 || flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR.0 as u32 != 0;
        let at = if untimed { Clock::now().unix - frames as f64 / RATE as f64 } else { clock.unix_of(at) };
        let place = ((at - *first.get_or_insert(at)) * RATE as f64).max(0.0) as u64;
        let hole = place.saturating_sub(written);
        let saved = (|| {
          if hole > HOLE {
            std::io::copy(&mut std::io::Read::take(std::io::repeat(0), hole * FRAME as u64), &mut file)?;
            written += hole;
          }
          match flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 {
            true => file.write_all(&vec![0; bytes]),
            false => file.write_all(std::slice::from_raw_parts(data, bytes)),
          }
        })();
        written += frames as u64;
        reader.ReleaseBuffer(frames).map_err(|e| e.message())?;
        saved.map_err(|e| e.to_string())?;
      }
      if last {
        break;
      }
      std::thread::sleep(Duration::from_millis(10));
    }
    let _ = client.Stop();
  }
  file.flush().map_err(|e| e.to_string())?;
  Ok(first)
}

/// The same moment on the clock sound is timed by and on the PC's own.
struct Clock {
  /// Tenths of a microsecond.
  counter: f64,
  /// Seconds since 1970.
  unix: f64,
}

impl Clock {
  fn now() -> Self {
    let (mut n, mut each) = (0, 1);
    // SAFETY: two numbers to write to. Neither call can fail since Windows XP.
    unsafe {
      let _ = QueryPerformanceFrequency(&mut each);
      let _ = QueryPerformanceCounter(&mut n);
    }
    Self { counter: n as f64 * 1e7 / each as f64, unix: SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs_f64() }
  }
  fn unix_of(&self, counter: u64) -> f64 {
    self.unix + (counter as f64 - self.counter) / 1e7
  }
}
