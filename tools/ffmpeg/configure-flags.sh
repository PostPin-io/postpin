# Sourced by build.sh. Everything ffmpeg can do is off, only what the plugins use is on.
# configure accepts unknown names WITHOUT a warning: every entry here needs a fixture in test/.
COMMON_FLAGS=(
  --enable-gpl --enable-libx264 --enable-zlib
  --enable-static --disable-shared
  --disable-everything --disable-autodetect
  --disable-doc --disable-debug --disable-ffplay
  --enable-ffmpeg --enable-ffprobe
  # https: the remote workers (PostPin Desktop, the headless worker) read originals and proxies
  # straight from presigned S3 URLs. TLS comes from the OS on macOS/Windows, mbedTLS on Linux
  --enable-protocol=file,pipe,http,https,tcp,tls
  --enable-demuxer=mov,matroska,mxf,avi,wav,aiff,mpegts,image2,ac3,eac3,flac
  # the server's worker (Docker image) and the remote workers read any upload, not only what an
  # editor exports: WebM with Vorbis, MPEG-1/2 with MP2 audio (MXF, XDCAM), DV, telephony PCM
  --enable-decoder=h264,hevc,prores,dnxhd,cfhd,qtrle,v210,r210,rawvideo,hap,jpeg2000,ffv1,mjpeg,mpeg1video,mpeg2video,mpeg4,dvvideo,vp8,vp9,av1,aac,mp3,mp2,alac,flac,opus,vorbis,ac3,eac3,pcm_s16le,pcm_s24le,pcm_s32le,pcm_f32le,pcm_f64le,pcm_s16be,pcm_s24be,pcm_s32be,pcm_f32be,pcm_u8,pcm_alaw,pcm_mulaw
  --enable-parser=h264,hevc,aac,ac3,flac,opus,vorbis,mpegaudio,mpegvideo,mpeg4video,dnxhd,vp8,vp9,av1
  # wrapped_avframe: needed by "-f null" (scene detection), otherwise ffmpeg exits with "Encoder not found"
  --enable-encoder=libx264,aac,mjpeg,png,rawvideo,wrapped_avframe,pcm_s16le
  --enable-muxer=hls,mp4,mov,null,image2pipe,rawvideo
  # color, overlay, setpts: a picture put together from clips (media/composite.ts, SoundCraft)
  --enable-filter=split,scale,pad,format,aformat,aresample,atrim,asetpts,null,anull,select,metadata,scdet,tile,fps,crop,hflip,vflip,transpose,rotate,setsar,color,overlay,setpts
  --enable-bsf=h264_mp4toannexb,aac_adtstoasc,extract_extradata
)

MACOS_FLAGS=(
  --enable-securetransport
  --enable-videotoolbox --enable-audiotoolbox
  --enable-encoder=h264_videotoolbox,hevc_videotoolbox
  --enable-hwaccel=h264_videotoolbox,hevc_videotoolbox,prores_videotoolbox
)

# --disable-autodetect also turns these off; without w32threads ffmpeg would run single-threaded
WINDOWS_FLAGS=(
  --enable-schannel
  --enable-w32threads
  # NVENC (NVIDIA), AMF (AMD) and QSV (Intel) load the driver's DLLs at runtime: headers
  # (nv-codec-headers, AMF) and libvpl's dispatcher are all they need here
  --enable-ffnvcodec --enable-nvenc --enable-amf --enable-libvpl
  --enable-encoder=h264_nvenc,h264_amf,h264_qsv
  --enable-d3d11va --enable-dxva2
  --enable-hwaccel=h264_d3d11va,hevc_d3d11va,h264_dxva2,hevc_dxva2
)
# Linux links glibc dynamically (everything else is static, see build.sh): only then can ffmpeg
# load the GPU drivers at runtime. NVENC loads libcuda/libnvidia-encode from the NVIDIA driver,
# VAAPI (Intel, AMD) the system's VA driver through our static libva. Machines without them use
# x264. Threads are on anyway, --disable-autodetect leaves pthreads alone.
# mbedTLS is Apache-2.0, which ffmpeg only takes as (L)GPL version 3: the Linux build is GPLv3
LINUX_FLAGS=(
  --enable-mbedtls --enable-version3
  --enable-ffnvcodec --enable-nvenc --enable-vaapi
  --enable-encoder=h264_nvenc,h264_vaapi
  --enable-filter=hwupload
)
