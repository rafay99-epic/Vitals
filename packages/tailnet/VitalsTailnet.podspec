Pod::Spec.new do |s|
  s.name           = 'VitalsTailnet'
  s.version        = '1.0.0'
  s.summary        = 'Embedded Tailscale node and file transfers for Vitals Remote'
  s.author         = 'Vitals'
  s.homepage       = 'https://vitals.rafay99.com'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.vendored_frameworks = 'ios/Tailnet.xcframework'
  s.source_files = 'ios/**/*.{swift,m,mm}'

  load 'nitrogen/generated/ios/VitalsTailnet+autolinking.rb'
  add_nitrogen_files(s)

  s.dependency 'React-jsi'
  s.dependency 'React-callinvoker'
  install_modules_dependencies(s)
end
