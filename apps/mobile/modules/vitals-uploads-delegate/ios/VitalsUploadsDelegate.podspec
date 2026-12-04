Pod::Spec.new do |s|
  s.name           = 'VitalsUploadsDelegate'
  s.version        = '1.0.0'
  s.summary        = 'Hands iOS background upload events to Vitals transfers'
  s.author         = 'Vitals'
  s.homepage       = 'https://vitals.rafay99.com'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
