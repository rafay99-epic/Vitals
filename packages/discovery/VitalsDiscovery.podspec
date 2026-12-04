require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'VitalsDiscovery'
  s.version        = package['version']
  s.summary        = 'Bonjour discovery of Vitals on the local network'
  s.license        = 'UNLICENSED'
  s.author         = 'Vitals'
  s.homepage       = 'https://vitals.local'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }

  s.source_files = 'ios/**/*.{swift,m,mm}'

  load 'nitrogen/generated/ios/VitalsDiscovery+autolinking.rb'
  add_nitrogen_files(s)

  s.dependency 'React-jsi'
  s.dependency 'React-callinvoker'
  install_modules_dependencies(s)
end
